import { randomUUID } from 'node:crypto';
import { bullPrefix, QUEUES, queueConnection } from '@carfax/queue';
import { Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let admin: Http;
let ops: Http;
let worker: Worker;
let broken = true;
const connection = queueConnection(process.env.REDIS_URL ?? 'redis://localhost:6379');

beforeAll(async () => {
  t = await startTestApp();
  admin = (await t.asUser((await createUser(t.db, { roles: ['admin'] })).phone, 'admin')).http;
  ops = (await t.asUser((await createUser(t.db, { roles: ['ops'] })).phone, 'admin')).http;
  // A worker for this test app's queues, with a handler we can break and fix.
  worker = new Worker(
    QUEUES.flagChecks,
    async () => {
      if (broken) throw new Error('flag check failed for +923451234567');
    },
    { connection, prefix: bullPrefix(process.env.REDIS_KEY_PREFIX) },
  );
});
afterAll(async () => {
  await worker?.close();
  connection.disconnect();
  await t?.close();
});

const queue = () => t.app.get(QueueService).client.queue(QUEUES.flagChecks);
async function until(check: () => Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('the queues dashboard backend', () => {
  it('a failed job shows in the failed list (phone scrubbed) and can be retried once fixed', async () => {
    const jobId = randomUUID();
    await t.app
      .get(QueueService)
      .client.enqueue(
        QUEUES.flagChecks,
        'check-job',
        { jobId },
        { jobId, backoff: { type: 'fixed', delay: 20 } },
      );
    await until(async () => (await (await queue().getJob(jobId))?.getState()) === 'failed');

    const counts = await admin.get('/v1/admin/queues').expect(200);
    expect(counts.body.find((q: { queue: string }) => q.queue === 'flag-checks')).toMatchObject({
      failed: 1,
    });
    const failed = await admin.get('/v1/admin/queues/flag-checks/failed').expect(200);
    expect(failed.body).toMatchObject([
      { id: jobId, name: 'check-job', data: { jobId }, attemptsMade: 5 },
    ]);
    expect(failed.body[0].failedReason).toBe('flag check failed for [phone]');

    broken = false;
    await admin.post(`/v1/admin/queues/flag-checks/jobs/${jobId}/retry`).expect(200);
    await until(async () => (await (await queue().getJob(jobId))?.getState()) === 'completed');
    // Only failed jobs can be retried.
    await admin.post(`/v1/admin/queues/flag-checks/jobs/${jobId}/retry`).expect(409);
  });

  it('only super admins; unknown queues and jobs are refused', async () => {
    await ops.get('/v1/admin/queues').expect(403);
    await t.http.get('/v1/admin/queues').expect(401);
    await admin.get('/v1/admin/queues/no-such-queue/failed').expect(400);
    await admin.post('/v1/admin/queues/flag-checks/jobs/does-not-exist/retry').expect(404);
  });
});
