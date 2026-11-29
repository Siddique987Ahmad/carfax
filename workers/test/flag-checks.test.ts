import { randomUUID } from 'node:crypto';
import { schema } from '@carfax/db';
import { QUEUES } from '@carfax/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { carJobIds, checkAndRecord, jobsToSweep } from '../src/flags/run';
import { graceRecheckId } from '../src/jobs/flag-checks';
import { hoursAgo, startWorkerTest, until, type WorkerTest } from './harness';

let w: WorkerTest;
let owner: WorkerTest['owner'];
let deps: WorkerTest['deps'];
let queues: WorkerTest['queues'];
let reviewerId: string;
let car: WorkerTest['car'];
let job: WorkerTest['job'];
let statusOf: WorkerTest['statusOf'];
let openFlags: WorkerTest['openFlags'];
const photo = (jobId: string, state: 'uploaded' | 'pending', ocr?: number) =>
  w.photo(jobId, state, { ocr });

beforeAll(async () => {
  w = await startWorkerTest();
  ({ owner, deps, queues, reviewerId, car, job, statusOf, openFlags } = w);
});
afterAll(async () => {
  await w?.close();
});

describe('through the queue, as after a sync push', () => {
  it('a clean job is approved within seconds', async () => {
    const id = await job(await car(), '2026-11-20', 50_000);
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId: id }, { jobId: id }); // as the API does
    await until(async () => (await statusOf(id)) === 'approved');
    expect(await openFlags(id)).toEqual([]);
  });

  it('a job whose photo is still uploading waits, with a re-check at the end of the grace period', async () => {
    const id = await job(await car(), '2026-11-20', 50_000, { photo: 'pending' });
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId: id }, { jobId: id });
    const recheck = await until(() => queues.queue(QUEUES.flagChecks).getJob(graceRecheckId(id)));
    expect(await recheck.getState()).toBe('delayed');
    expect(recheck.opts.delay).toBeGreaterThan(23.9 * 3_600_000);
    expect(await statusOf(id)).toBe('submitted');

    // The photo finishes uploading within 24 hours: approved, never NO_PHOTO.
    // (In production the photo worker queues this check once it has processed the file.)
    const now = new Date();
    await owner
      .update(schema.jobPhotos)
      .set({
        uploadedAt: now,
        processedAt: now,
        thumbKey: 'x.thumb.jpg',
        displayKey: 'x.display.jpg',
      })
      .where(eq(schema.jobPhotos.jobId, id));
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId: id }, { jobId: `${id}-photo` });
    await until(async () => (await statusOf(id)) === 'approved');
    expect(await openFlags(id)).toEqual([]);
  });

  it('check-car re-checks a whole car after ops corrects a reading', async () => {
    const carId = await car();
    const typo = await job(carId, '2026-03-01', 900_000, { status: 'approved' }); // should have been 90,000
    const later = await job(carId, '2026-06-01', 95_000);
    expect(await checkAndRecord(deps.db, later)).toEqual({
      status: 'flagged',
      flags: ['MILEAGE_DROP'],
    });

    await owner.update(schema.jobs).set({ odometerKm: 90_000 }).where(eq(schema.jobs.id, typo));
    await queues.enqueue(QUEUES.flagChecks, 'check-car', { carId }, { jobId: `car-${carId}-1` });
    await until(async () => (await statusOf(later)) === 'approved');
    expect(await openFlags(later)).toEqual([]);
    const [closed] = await owner
      .select()
      .from(schema.jobFlags)
      .where(eq(schema.jobFlags.jobId, later));
    expect(closed).toMatchObject({ code: 'MILEAGE_DROP', resolvedBy: null });
    expect(closed!.resolvedAt).toBeInstanceOf(Date);
  });
});

describe('the rules against real data', () => {
  it('a job synced late, dated before a lower reading, is flagged; the other job is left alone', async () => {
    const carId = await car();
    const september = await job(carId, '2026-09-01', 50_000, { status: 'approved' });
    const june = await job(carId, '2026-06-01', 70_000); // logged in June, synced in November
    expect(await checkAndRecord(deps.db, june)).toEqual({
      status: 'flagged',
      flags: ['MILEAGE_DROP'],
    });
    const [flag] = await owner
      .select()
      .from(schema.jobFlags)
      .where(eq(schema.jobFlags.jobId, june));
    expect(flag!.details).toEqual({
      thisKm: 70_000,
      comparedJobId: september,
      comparedKm: 50_000,
      comparedIs: 'later',
    });
    expect(await statusOf(september)).toBe('approved');
  });

  it('no photo after 24 hours is flagged; when it arrives later, the flag closes and the job is approved', async () => {
    const id = await job(await car(), '2026-11-20', 50_000, {
      photo: 'none',
      syncedAt: hoursAgo(25),
    });
    expect(await checkAndRecord(deps.db, id)).toEqual({ status: 'flagged', flags: ['NO_PHOTO'] });
    expect(await checkAndRecord(deps.db, id)).toEqual({ status: 'flagged', flags: ['NO_PHOTO'] }); // twice: still one flag
    expect(await openFlags(id)).toEqual(['NO_PHOTO']);
    await photo(id, 'uploaded');
    expect(await checkAndRecord(deps.db, id)).toEqual({ status: 'approved', flags: [] });
  });

  it('a misread odometer and a photo taken far away are flagged together', async () => {
    const id = await job(await car(), '2026-11-20', 84_250, { photo: 'none' });
    const p = await photo(id, 'uploaded', 48_250);
    await owner
      .update(schema.jobPhotos)
      .set({ lat: 33.6938, lng: 73.0281 })
      .where(eq(schema.jobPhotos.id, p));
    const outcome = await checkAndRecord(deps.db, id);
    expect(outcome.status).toBe('flagged');
    expect(await openFlags(id)).toEqual(
      expect.arrayContaining(['OCR_MISMATCH', 'FAR_FROM_GARAGE']),
    );
  });

  it('a 4th job in a week is flagged; rejected jobs do not count', async () => {
    const carId = await car();
    await job(carId, '2026-11-01', 1_000, { status: 'approved' });
    await job(carId, '2026-11-02', 1_100, { status: 'approved' });
    const rejected = await job(carId, '2026-11-03', 1_200, { status: 'rejected' });
    const third = await job(carId, '2026-11-04', 1_300);
    expect((await checkAndRecord(deps.db, third)).status).toBe('approved');
    const fourth = await job(carId, '2026-11-05', 1_400);
    expect(await checkAndRecord(deps.db, fourth)).toEqual({
      status: 'flagged',
      flags: ['MANY_JOBS_SHORT_TIME'],
    });
    expect(await checkAndRecord(deps.db, rejected)).toEqual({
      status: 'skipped',
      reason: 'rejected',
    });
  });

  it('never overrides ops: a job a person approved stays approved when its car is re-checked', async () => {
    const carId = await car();
    await job(carId, '2026-03-01', 90_000, { status: 'approved' });
    const reviewed = await job(carId, '2026-06-01', 60_000);
    await checkAndRecord(deps.db, reviewed);
    // Ops reviews it (admin/10): approves, resolving its flags as themselves.
    await owner.update(schema.jobs).set({ status: 'approved' }).where(eq(schema.jobs.id, reviewed));
    await owner
      .update(schema.jobFlags)
      .set({ resolvedBy: reviewerId, resolvedAt: new Date() })
      .where(eq(schema.jobFlags.jobId, reviewed));
    expect(await checkAndRecord(deps.db, reviewed)).toEqual({
      status: 'skipped',
      reason: 'reviewed',
    });
    expect(await statusOf(reviewed)).toBe('approved');
    expect(await openFlags(reviewed)).toEqual([]);
    expect(await carJobIds(deps.db, carId)).toHaveLength(2);
  });

  it('prefers a checked photo over a newer one still being checked, and waits while only an unchecked one exists', async () => {
    const id = await job(await car(), '2026-11-20', 50_000, { photo: 'none' });
    await w.photo(id, 'unprocessed');
    expect((await checkAndRecord(deps.db, id)).status).toBe('waiting');
    await w.photo(id, 'uploaded', { takenAt: new Date(Date.now() - 60_000) });
    expect(await checkAndRecord(deps.db, id)).toEqual({ status: 'approved', flags: [] });
  });

  it('a broken odometer needs no photo and is approved straight away', async () => {
    const id = await job(await car(), '2026-11-20', null);
    expect(await checkAndRecord(deps.db, id)).toEqual({ status: 'approved', flags: [] });
  });

  it('an unknown job id is skipped, not an error', async () => {
    expect(await checkAndRecord(deps.db, randomUUID())).toEqual({
      status: 'skipped',
      reason: 'not_found',
    });
  });
});

describe('the sweeper', () => {
  it('finds submitted jobs older than 5 minutes, but not those waiting for their photo', async () => {
    const carId = await car();
    const missed = await job(carId, '2026-11-10', 10_000, { syncedAt: hoursAgo(0.2) });
    const fresh = await job(await car(), '2026-11-10', 10_000, { syncedAt: hoursAgo(0.01) });
    const uploading = await job(await car(), '2026-11-10', 10_000, {
      photo: 'pending',
      syncedAt: hoursAgo(1),
    });
    const graceOver = await job(await car(), '2026-11-10', 10_000, {
      photo: 'pending',
      syncedAt: hoursAgo(25),
    });
    const broken = await job(await car(), '2026-11-10', null, { syncedAt: hoursAgo(1) });
    const found = await jobsToSweep(deps.db);
    expect(found).toEqual(expect.arrayContaining([missed, graceOver, broken]));
    expect(found).not.toContain(fresh);
    expect(found).not.toContain(uploading);

    // Its scheduled run queues them, and the workers decide them.
    await queues.enqueue(QUEUES.flagChecks, 'sweep', {}, { jobId: 'sweep-test' });
    await until(async () => (await statusOf(missed)) === 'approved');
    await until(async () => (await statusOf(graceOver)) === 'flagged');
    expect(await openFlags(graceOver)).toEqual(['NO_PHOTO']);
    expect(await statusOf(uploading)).toBe('submitted');
  });
});
