import { randomUUID } from 'node:crypto';
import { schema } from '@carfax/db';
import type { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { StorageService } from '../src/storage/storage.module';
import { photoKey } from '../src/uploads/uploads.controller';
import { createGarage, nextPlate } from './factories';
import { startTestApp, type TestApp } from './harness';

// Its own file, because it reads this app's logs (see harness.ts).
let t: TestApp;
let http: Awaited<ReturnType<TestApp['asUser']>>['http'];
let queue: Queue;
let garageId: string;
beforeAll(async () => {
  t = await startTestApp();
  const g = await createGarage(t.db);
  garageId = g.garage.id;
  http = (await t.asUser(g.owner.phone)).http;
  queue = t.app.get(QueueService).client.queue('flag-checks');
});
afterAll(async () => {
  await t?.close();
});

function oneJob() {
  const car = randomUUID();
  const job = randomUUID();
  return {
    job,
    body: {
      changes: {
        cars: { created: [{ id: car, reg_no: nextPlate() }] },
        jobs: {
          created: [
            {
              id: job,
              car_id: car,
              service_date: '2026-11-20',
              odometer_km: 1000,
              device_created_at: Date.now(),
            },
          ],
        },
        job_items: { created: [{ id: randomUUID(), job_id: job, work_type: 'oil_change' }] },
      },
    },
  };
}

describe('flag checks for new jobs', () => {
  it('each new job is queued once for its flag check; a resend queues nothing new', async () => {
    const { job, body } = oneJob();
    await http.post('/v1/sync/push').send(body).expect(200);
    await http.post('/v1/sync/push').send(body).expect(200);
    const queued = await queue.getJob(job);
    expect(queued?.data).toEqual({ jobId: job });
    expect(await queue.getJobCountByTypes('waiting', 'delayed', 'prioritized')).toBe(1);
  });

  it('when queueing fails, the push still succeeds and the job stays submitted for the sweeper', async () => {
    const spy = vi.spyOn(queue, 'addBulk').mockRejectedValueOnce(new Error('Redis is down'));
    const { job, body } = oneJob();
    const res = await http.post('/v1/sync/push').send(body).expect(200);
    expect(res.body.newJobs).toBe(1);
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, job));
    expect(row!.status).toBe('submitted');
    expect(t.logs.join('\n')).toContain("couldn't queue flag checks");
    spy.mockRestore();
  });
});

describe('photo processing and re-checks', () => {
  it('a photo is queued for processing once its file is confirmed in storage, and only then', async () => {
    const { job, body } = oneJob();
    const photo = randomUUID();
    const key = photoKey(garageId, job, photo);
    const row = {
      id: photo,
      job_id: job,
      kind: 'odometer',
      taken_at: Date.now(),
      storage_key: key,
    };
    await http
      .post('/v1/sync/push')
      .send({ changes: { ...body.changes, job_photos: { created: [row] } } })
      .expect(200);
    const photos = t.app.get(QueueService).client.queue('photos');
    expect(await photos.getJob(photo)).toBeUndefined(); // the file isn't there yet

    // Resent before the file is in storage: nothing new.
    await http
      .post('/v1/sync/push')
      .send({ changes: { job_photos: { updated: [row] } } })
      .expect(200);
    expect(await photos.getJob(photo)).toBeUndefined();

    const storage = t.app.get(StorageService);
    const file = Buffer.from([0xff, 0xd8, 1, 2, 3]);
    const url = await storage.signUpload(storage.photosBucket, key, 'image/jpeg', file.length, 60);
    await fetch(url, { method: 'PUT', body: file, headers: { 'content-type': 'image/jpeg' } });
    await http
      .post('/v1/sync/push')
      .send({ changes: { job_photos: { updated: [row] } } })
      .expect(200);
    expect((await photos.getJob(photo))?.data).toEqual({ photoId: photo });
    // A later resend adds nothing: it was already confirmed.
    await photos.remove(photo);
    await http
      .post('/v1/sync/push')
      .send({ changes: { job_photos: { updated: [row] } } })
      .expect(200);
    expect(await photos.getJob(photo)).toBeUndefined();
  });

  it('a car re-check (after an ops edit) is queued every time', async () => {
    const carId = randomUUID();
    const service = t.app.get(QueueService);
    await service.enqueueCarCheck(carId);
    await service.enqueueCarCheck(carId);
    const queued = (await queue.getJobs(['waiting'])).filter((j) => j.name === 'check-car');
    expect(queued.map((j) => j.data)).toEqual([{ carId }, { carId }]);
  });
});
