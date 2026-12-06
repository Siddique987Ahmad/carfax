import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pakistanDate, writeMetricsForDays } from '../src/daily-metrics';
import { SCHEDULES } from '../src/schedules';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

describe('daily metrics (admin/16)', () => {
  it('Pakistan dates: 20:00 UTC is already the next day in Karachi', () => {
    expect(pakistanDate(new Date('2026-12-05T20:00:00Z'))).toBe('2026-12-06');
    expect(pakistanDate(new Date('2026-12-05T20:00:00Z'), 1)).toBe('2026-12-05');
  });

  it('writes each past day up to yesterday, and a rerun overwrites', async () => {
    const now = new Date('2026-12-05T22:00:00Z'); // 03:00 on Dec 6 in Karachi
    const car = await w.car();
    await w.job(car, '2026-12-04', 10_000);
    await w.job(car, '2026-12-05', 10_500);
    const first = await writeMetricsForDays(w.deps.db, 3, now);
    expect(first.through).toBe('2026-12-05');
    const value = async (date: string, metric: string) =>
      (
        await w.owner
          .select({ v: schema.dailyMetrics.value })
          .from(schema.dailyMetrics)
          .where(
            and(
              eq(schema.dailyMetrics.date, date),
              eq(schema.dailyMetrics.city, 'all'),
              eq(schema.dailyMetrics.metric, metric),
            ),
          )
      ).map((r) => r.v);
    expect(await value('2026-12-05', 'jobs')).toEqual([1]);
    expect(await value('2026-12-05', 'active_garages')).toEqual([1]);
    expect(await value('2026-12-05', 'jobs_per_garage_week')).toEqual([2]);
    expect(await value('2026-12-03', 'jobs')).toEqual([0]);
    expect(await value('2026-12-06', 'jobs')).toEqual([]); // today isn't over

    const again = await writeMetricsForDays(w.deps.db, 3, now);
    expect(again.rows).toBe(first.rows);
    expect(await value('2026-12-05', 'jobs')).toEqual([1]);
  });

  it('runs nightly after the reminder outcomes', () => {
    expect(SCHEDULES.find((s) => s.id === 'daily-metrics')).toMatchObject({
      name: 'daily-metrics',
      pattern: '45 3 * * *',
    });
  });
});
