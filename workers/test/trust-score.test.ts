import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { trustScoresHandler } from '../src/jobs/trust-scores';
import { recalculateTrustScores } from '../src/trust-score';
import { SCHEDULES } from '../src/schedules';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

const scoreOf = async (id: string) =>
  (
    await w.owner
      .select({ s: schema.garages.trustScore })
      .from(schema.garages)
      .where(eq(schema.garages.id, id))
  )[0]!.s;

describe('nightly trust scores (admin/15)', () => {
  it('a garage with many flags and missing photos drops; a clean one stays at 100', async () => {
    // The harness garage: 10 jobs, 6 flagged, 4 without a photo, all on one car.
    const car = await w.car();
    for (let i = 0; i < 10; i++) {
      const id = await w.job(car, `2026-11-${String(10 + i).padStart(2, '0')}`, 10_000 + i * 1000, {
        photo: i < 4 ? 'none' : 'uploaded',
      });
      if (i < 6) await w.owner.insert(schema.jobFlags).values({ jobId: id, code: 'MILEAGE_DROP' });
    }
    const [clean] = await w.owner
      .insert(schema.garages)
      .values({ ownerId: w.userId, name: 'Clean Motors', city: 'Lahore', status: 'active' })
      .returning();

    const result = await recalculateTrustScores(w.deps.db);
    expect(result.changed).toBeGreaterThanOrEqual(1);
    const low = await scoreOf(w.garageId);
    expect(low).toBeLessThan(50);
    expect(await scoreOf(clean!.id)).toBe(100);

    // A second run changes nothing.
    expect((await recalculateTrustScores(w.deps.db)).changed).toBe(0);
    // A suspended garage keeps its last score.
    await w.owner
      .update(schema.garages)
      .set({ status: 'suspended' })
      .where(eq(schema.garages.id, w.garageId));
    await w.owner.delete(schema.jobFlags);
    await recalculateTrustScores(w.deps.db);
    expect(await scoreOf(w.garageId)).toBe(low);
  });

  it('runs nightly from the scheduled queue', () => {
    expect(SCHEDULES.find((s) => s.id === 'trust-scores')).toMatchObject({
      name: 'trust-scores',
      pattern: '0 4 * * *',
    });
    expect(typeof trustScoresHandler).toBe('function');
  });
});
