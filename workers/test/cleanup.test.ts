import { createHash, randomUUID } from 'node:crypto';
import { schema } from '@carfax/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCleanup } from '../src/cleanup/run';
import {
  deadRefreshTokens,
  orphanPhotos,
  searchIpHashes,
  unpaidOrders,
} from '../src/cleanup/rules';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

const DAY = 86_400_000;
/** Eight days from now: everything uploaded today looks 8 days old (storage dates can't be set). */
const LATER = () => new Date(Date.now() + 8 * DAY);
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);
const exists = (key: string) =>
  w.storage.get(key).then(
    () => true,
    () => false,
  );

describe('orphan photos', () => {
  it('a photo whose job never synced goes after 7 days; a job’s photo and its versions stay', async () => {
    const prefix = `jobs/${w.garageId}/`;
    const orphan = `${prefix}${randomUUID()}/${randomUUID()}.jpg`;
    const jobId = await w.job(await w.car(), '2026-11-20', 50_000, { photo: 'none' });
    const photoId = await w.photo(jobId, 'uploaded');
    const original = `${prefix}${jobId}/${photoId}.jpg`;
    const kept = [
      original,
      original.replace('.jpg', '.thumb.jpg'),
      original.replace('.jpg', '.display.jpg'),
    ];
    for (const key of [orphan, ...kept]) await w.storage.put(key, Buffer.from('jpeg'));

    // Today nothing is old enough.
    expect(
      await orphanPhotos(w.deps.db, w.storage, {
        now: new Date(),
        dryRun: false,
        photoPrefix: prefix,
      }),
    ).toBe(0);
    // A dry run counts it and deletes nothing.
    const opts = { now: LATER(), photoPrefix: prefix };
    expect(await orphanPhotos(w.deps.db, w.storage, { ...opts, dryRun: true })).toBe(1);
    expect(await exists(orphan)).toBe(true);

    expect(await orphanPhotos(w.deps.db, w.storage, { ...opts, dryRun: false })).toBe(1);
    expect(await exists(orphan)).toBe(false);
    for (const key of kept) expect(await exists(key)).toBe(true);
  });
});

describe('refresh tokens', () => {
  it('revoked or expired more than a day ago are deleted; live and recent ones stay', async () => {
    const [user] = await w.owner
      .insert(schema.users)
      .values({ phone: '+923007770001', name: 'Token' })
      .returning();
    const token = (over: Partial<typeof schema.refreshTokens.$inferInsert>) => ({
      userId: user!.id,
      familyId: randomUUID(),
      audience: 'garage' as const,
      tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
      expiresAt: new Date(Date.now() + 30 * DAY),
      ...over,
    });
    const rows = await w.owner
      .insert(schema.refreshTokens)
      .values([
        token({ revokedAt: daysAgo(2) }), // rotated two days ago
        token({ expiresAt: daysAgo(2) }), // expired
        token({}), // in use
        token({ revokedAt: new Date(Date.now() - 3_600_000) }), // revoked an hour ago
      ])
      .returning({ id: schema.refreshTokens.id });
    const now = new Date();
    expect(await deadRefreshTokens(w.deps.db, { now, dryRun: true })).toBe(2);
    expect(await deadRefreshTokens(w.deps.db, { now, dryRun: false })).toBe(2);
    const left = await w.owner
      .select({ id: schema.refreshTokens.id })
      .from(schema.refreshTokens)
      .where(eq(schema.refreshTokens.userId, user!.id));
    expect(left.map((r) => r.id).sort()).toEqual([rows[2]!.id, rows[3]!.id].sort());
  });
});

describe('report orders', () => {
  it('only unpaid priced orders older than 30 days go; free, paid and built ones stay', async () => {
    const carId = await w.car();
    const make = async (
      values: Partial<typeof schema.reportOrders.$inferInsert>,
      createdDaysAgo: number,
    ) =>
      (
        await w.owner
          .insert(schema.reportOrders)
          .values({ carId, createdAt: daysAgo(createdDaysAgo), ...values })
          .returning({ id: schema.reportOrders.id })
      )[0]!.id;
    const abandoned = await make({ pricePkr: 500 }, 31);
    const cancelled = await make({ pricePkr: 500, status: 'cancelled' }, 40);
    const recent = await make({ pricePkr: 500 }, 5);
    const free = await make({}, 60);
    const paid = await make({ pricePkr: 500, status: 'paid' }, 60);
    const delivered = await make({ pricePkr: 500, status: 'delivered' }, 60);

    expect(await unpaidOrders(w.deps.db, { now: new Date(), dryRun: false })).toBe(2);
    const left = (
      await w.owner
        .select({ id: schema.reportOrders.id })
        .from(schema.reportOrders)
        .where(eq(schema.reportOrders.carId, carId))
    ).map((r) => r.id);
    expect(left.sort()).toEqual([recent, free, paid, delivered].sort());
    expect(left).not.toContain(abandoned);
    expect(left).not.toContain(cancelled);
  });
});

describe('search IP hashes (api/15)', () => {
  it('are cleared after 30 days; the searches stay for the metrics', async () => {
    const [old, fresh] = await w.owner
      .insert(schema.searches)
      .values([
        { queryNormalised: 'LEA1111', found: false, ipHash: 'a', createdAt: daysAgo(31) },
        { queryNormalised: 'LEA2222', found: false, ipHash: 'b', createdAt: daysAgo(5) },
      ])
      .returning();
    expect(await searchIpHashes(w.deps.db, { now: new Date(), dryRun: true })).toBeGreaterThan(0);
    await searchIpHashes(w.deps.db, { now: new Date(), dryRun: false });
    const rows = await w.owner.select().from(schema.searches);
    expect(rows.find((r) => r.id === old!.id)).toMatchObject({ ipHash: null });
    expect(rows.find((r) => r.id === fresh!.id)).toMatchObject({ ipHash: 'b' });
  });
});

describe('the nightly run', () => {
  it('never touches jobs, their photos or the audit log, and reports counts only', async () => {
    const jobId = await w.job(await w.car(), '2025-01-01', 10_000, { status: 'approved' });
    await w.owner
      .insert(schema.auditLogs)
      .values({ action: 'job.approve', entity: 'job', entityId: jobId });
    const count = async (table: string) =>
      (
        (await w.owner.execute(sql.raw(`select count(*)::int as n from ${table}`))).rows[0] as {
          n: number;
        }
      ).n;
    const before = {
      jobs: await count('jobs'),
      job_photos: await count('job_photos'),
      audit_logs: await count('audit_logs'),
    };

    const report = await runCleanup(
      { db: w.deps.db, storage: w.storage },
      { now: LATER(), dryRun: false, photoPrefix: `jobs/${w.garageId}/` },
    );
    expect(report).toMatchObject({ dryRun: false, failed: [] });
    expect(Object.values(report.counts).every((n) => Number.isInteger(n) && n >= 0)).toBe(true);
    expect({
      jobs: await count('jobs'),
      job_photos: await count('job_photos'),
      audit_logs: await count('audit_logs'),
    }).toEqual(before);
  });

  it('one failing rule does not stop the others; it is reported', async () => {
    const broken = {
      list: async function* () {
        yield* [];
        throw new Error('storage down');
      },
    } as unknown as WorkerTest['storage'];
    const report = await runCleanup({ db: w.deps.db, storage: broken }, { dryRun: true });
    expect(report.counts.orphanPhotos).toBe(-1);
    expect(report.counts.deadRefreshTokens).toBeGreaterThanOrEqual(0);
    expect(report.failed).toEqual(['orphanPhotos: storage down']);
  });
});
