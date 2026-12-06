import { randomUUID } from 'node:crypto';
import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { StorageService } from '../src/storage/storage.module';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
let opsId: string;
let garage: Awaited<ReturnType<typeof createGarage>>;
let ownerApp: Http;
beforeAll(async () => {
  t = await startTestApp();
  const o = await createUser(t.db, { roles: ['ops'], name: 'Reviewer' });
  opsId = o.id;
  ops = (await t.asUser(o.phone, 'admin')).http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  garage = await createGarage(t.db, { name: 'Review Motors' });
  await t.db
    .update(schema.garages)
    .set({ lat: 31.5104, lng: 74.3416 })
    .where(eq(schema.garages.id, garage.garage.id));
  ownerApp = (await t.asUser(garage.owner.phone)).http;
});
afterAll(async () => {
  await t?.close();
});

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);
async function upload(key: string) {
  const storage = t.app.get(StorageService);
  const url = await storage.signUpload(storage.photosBucket, key, 'image/jpeg', jpeg.length, 60);
  const res = await fetch(url, {
    method: 'PUT',
    body: jpeg,
    headers: { 'content-type': 'image/jpeg', 'content-length': String(jpeg.length) },
  });
  expect(res.ok).toBe(true);
}

/** A car with an earlier visit at 84,250 km, then this flagged one at 61,000 (photo says 86,100). */
async function flaggedJob(opts: { photo?: boolean } = {}) {
  const { car } = await createCar(t.db);
  const base = {
    garageId: garage.garage.id,
    carId: car.id,
    createdBy: garage.owner.id,
    deviceCreatedAt: new Date(),
  };
  await t.db
    .insert(schema.jobs)
    .values({ ...base, serviceDate: '2026-10-01', odometerKm: 84_250, status: 'approved' });
  const [job] = await t.db
    .insert(schema.jobs)
    .values({
      ...base,
      serviceDate: '2026-12-01',
      odometerKm: 61_000,
      regNo: 'LEC777',
      status: 'flagged',
    })
    .returning();
  await t.db
    .insert(schema.jobItems)
    .values({ jobId: job!.id, workType: 'oil_change', labourPricePkr: 500 });
  await t.db.insert(schema.jobFlags).values([
    { jobId: job!.id, code: 'MILEAGE_DROP', details: { previousKm: 84_250, thisKm: 61_000 } },
    { jobId: job!.id, code: 'OCR_MISMATCH', details: { typedKm: 61_000, photoKm: 86_100 } },
  ]);
  let photoId: string | undefined;
  if (opts.photo !== false) {
    photoId = randomUUID();
    const key = `jobs/${garage.garage.id}/${job!.id}/${photoId}.jpg`;
    for (const k of [key, key.replace('.jpg', '.display.jpg'), key.replace('.jpg', '.thumb.jpg')])
      await upload(k);
    await t.db.insert(schema.jobPhotos).values({
      id: photoId,
      jobId: job!.id,
      kind: 'odometer',
      storageKey: key,
      uploadedAt: new Date(),
      processedAt: new Date(),
      displayKey: key.replace('.jpg', '.display.jpg'),
      thumbKey: key.replace('.jpg', '.thumb.jpg'),
      takenAt: new Date(),
      ocrReading: 86_100,
      lat: 31.511,
      lng: 74.342,
    });
  }
  return { jobId: job!.id, carId: car.id, photoId };
}
const decide = (http: Http, id: string, body: Record<string, unknown>) =>
  http.patch(`/v1/admin/jobs/${id}`).send(body);

describe('GET /v1/admin/jobs/:id (admin/10)', () => {
  it('everything to judge it: job, items, signed photo links, flags, mileage timeline', async () => {
    const { jobId, photoId } = await flaggedJob();
    const res = await support.get(`/v1/admin/jobs/${jobId}`).expect(200);
    const r = res.body;
    expect(r).toMatchObject({
      status: 'flagged',
      odometerKm: 61_000,
      regNo: 'LEC777',
      garage: { name: 'Review Motors' },
      items: [{ workType: 'oil_change', labourPricePkr: 500 }],
    });
    expect(r.flags.map((f: { code: string }) => f.code)).toEqual(['MILEAGE_DROP', 'OCR_MISMATCH']);
    expect(r.flags[0].description).toMatch(/lower than an earlier visit/);
    expect(
      r.carTimeline.map((x: { odometerKm: number; isThisJob: boolean }) => [
        x.odometerKm,
        x.isThisJob,
      ]),
    ).toEqual([
      [84_250, false],
      [61_000, true],
    ]);
    const [photo] = r.photos;
    expect(photo).toMatchObject({ id: photoId, state: 'ready', ocrReading: 86_100 });
    expect(photo.distanceFromGarageKm).toBeLessThan(1);
    // A short-lived signed link to the display version, never to the original.
    expect(photo.displayUrl).toMatch(/\.display\.jpg\?.*X-Amz-Expires=300/);
    expect((await fetch(photo.displayUrl)).status).toBe(200);
    expect(JSON.stringify(r)).not.toContain(`${photoId}.jpg?`);
  });

  it('the original only on request, audited', async () => {
    const { jobId, photoId } = await flaggedJob();
    const res = await support.get(`/v1/admin/jobs/${jobId}/photos/${photoId}/original`).expect(200);
    expect(res.body.url).toMatch(new RegExp(`${photoId}\\.jpg\\?`));
    expect((await fetch(res.body.url)).status).toBe(200);
    const [log] = await t.db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.entityId, jobId),
          eq(schema.auditLogs.action, 'photo.view_original'),
        ),
      );
    expect(log).toBeTruthy();
    await support.get(`/v1/admin/jobs/${jobId}/photos/${randomUUID()}/original`).expect(404);
  });

  it('nextFlaggedJobId points at another job in the queue', async () => {
    const a = await flaggedJob({ photo: false });
    const r = (await ops.get(`/v1/admin/jobs/${a.jobId}`).expect(200)).body;
    expect(r.nextFlaggedJobId).toBeTruthy();
    expect(r.nextFlaggedJobId).not.toBe(a.jobId);
  });
});

describe('PATCH /v1/admin/jobs/:id (admin/10)', () => {
  it('approve with a corrected reading: flags resolved by the reviewer, audited, garage told, car re-checked', async () => {
    const { jobId, carId } = await flaggedJob();
    const check = vi.spyOn(t.app.get(QueueService), 'enqueueCarCheck');
    const res = await decide(ops, jobId, {
      decision: 'approve',
      note: 'Photo clearly shows 86,100; typo by the mechanic',
      correctedOdometerKm: 86_100,
    }).expect(200);
    expect(res.body).toEqual({ status: 'approved', resolvedFlags: 2, odometerCorrected: true });

    const [job] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(job).toMatchObject({ status: 'approved', odometerKm: 86_100 });
    const flags = await t.db.select().from(schema.jobFlags).where(eq(schema.jobFlags.jobId, jobId));
    expect(flags.every((f) => f.resolvedBy === opsId && f.resolvedAt)).toBe(true);
    expect(check).toHaveBeenCalledWith(carId);

    const logs = await t.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, jobId));
    const approve = logs.find((l) => l.action === 'job.approve')!;
    expect(approve).toMatchObject({
      actorId: opsId,
      note: 'Photo clearly shows 86,100; typo by the mechanic',
      before: { status: 'flagged' },
      after: { status: 'approved', resolvedFlags: ['MILEAGE_DROP', 'OCR_MISMATCH'] },
    });
    expect(logs.find((l) => l.action === 'job.correct')!.note).toBe(
      'Odometer reading corrected from 61,000 km to 86,100 km.',
    );

    // The garage sees both as review notes on its job.
    const seen = await ownerApp.get(`/v1/jobs/${jobId}`).expect(200);
    expect(seen.body.reviewNotes.map((n: { action: string }) => n.action)).toEqual([
      'job.approve',
      'job.correct',
    ]);
    // Decided once: a second decision is refused.
    await decide(ops, jobId, { decision: 'reject', note: 'changed my mind' }).expect(409);
    check.mockRestore();
  });

  it('reject keeps it out of reports; no correction, no re-check', async () => {
    const { jobId } = await flaggedJob({ photo: false });
    const check = vi.spyOn(t.app.get(QueueService), 'enqueueCarCheck');
    await decide(ops, jobId, {
      decision: 'reject',
      note: 'Reading impossible',
      correctedOdometerKm: 1,
    }).expect(200);
    const [job] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(job).toMatchObject({ status: 'rejected', odometerKm: 61_000 });
    expect(check).not.toHaveBeenCalled();
    check.mockRestore();
  });

  it('needs a note and jobs.review: support can look but not decide', async () => {
    const { jobId } = await flaggedJob({ photo: false });
    await decide(ops, jobId, { decision: 'approve', note: '' }).expect(400);
    await decide(ops, jobId, { decision: 'maybe', note: 'hmm hmm' }).expect(400);
    await decide(support, jobId, { decision: 'approve', note: 'Looks fine to me' }).expect(403);
    await decide(ops, randomUUID(), { decision: 'approve', note: 'Looks fine' }).expect(404);
  });
});
