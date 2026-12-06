import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Db } from '@carfax/db';
import { bullPrefix, QUEUES, QueueClient, queueConnection } from '@carfax/queue';
import type { Job } from 'bullmq';
import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { heartbeat, heartbeatKey } from '../src/jobs/heartbeat';
import { createLogger } from '../src/logger';
import type { Processors, WorkerDeps } from '../src/processors';
import { registerSchedules } from '../src/schedules';
import type { PhotoStorage } from '../src/storage';
import type { Messenger } from '@carfax/messaging';
import { type RunningWorkers, startWorkers } from '../src/worker';

const envFile = new URL('../../.env', import.meta.url);
if (!process.env.REDIS_URL && existsSync(envFile)) process.loadEnvFile(envFile);
const redisUrl = process.env.REDIS_URL!;

// Each run gets its own Redis keys, like the API's test files.
const keyPrefix = `test:${randomUUID()}:`;
const logs: string[] = [];
const logger = createLogger('info', { write: (line: string) => void logs.push(line) });
let redis: Redis;
let producerConn: Redis;
let queues: QueueClient; // what the API uses to add jobs
let running: RunningWorkers | undefined;

beforeAll(() => {
  redis = new Redis(redisUrl);
  producerConn = queueConnection(redisUrl);
  queues = new QueueClient(producerConn, bullPrefix(keyPrefix));
});
afterEach(async () => {
  await running?.stop();
  running = undefined;
  for (const name of Object.values(QUEUES)) await queues.queue(name).obliterate({ force: true });
});
afterAll(async () => {
  await queues.close();
  producerConn.disconnect();
  redis.disconnect();
});

function start(processors: Processors) {
  const deps: WorkerDeps = {
    db: {} as Db,
    storage: {} as PhotoStorage,
    reports: {} as WorkerDeps['reports'],
    pdf: {} as WorkerDeps['pdf'],
    messenger: {} as Messenger,
    publicWebUrl: '',
    cleanupEnabled: false,
    redis,
    queues,
    payments: {},
    logger,
    keyPrefix,
  };
  running = startWorkers({ redisUrl, keyPrefix, concurrency: 2, processors, deps });
  return running;
}
async function until<T>(check: () => Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
}
const state = (queue: string, id: string) =>
  queues
    .queue(queue as never)
    .getJob(id)
    .then((j) => j?.getState());

describe('running jobs', () => {
  it('a job added the way the API adds it is run by a worker', async () => {
    start({ scheduled: { heartbeat } });
    await queues.enqueue(QUEUES.scheduled, 'heartbeat', {}, { jobId: 'hb-1' });
    await until(async () => (await state('scheduled', 'hb-1')) === 'completed');
    expect(await redis.get(heartbeatKey(keyPrefix))).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('the same job added twice runs once, so it changes nothing the second time', async () => {
    let runs = 0;
    start({ 'flag-checks': { 'check-job': async () => void runs++ } });
    const jobId = randomUUID();
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId }, { jobId });
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId }, { jobId });
    await until(async () => (await state('flag-checks', jobId)) === 'completed');
    await new Promise((r) => setTimeout(r, 200));
    expect(runs).toBe(1);
  });
});

describe('failures', () => {
  it('a job that keeps failing ends up in the failed list after 5 tries, and can be retried', async () => {
    let attempts = 0;
    let broken = true;
    start({
      'flag-checks': {
        'check-job': async () => {
          attempts++;
          if (broken) throw new Error('database is down for +923001234567');
        },
      },
    });
    const jobId = randomUUID();
    // Short waits between tries for the test; real jobs wait 10 s, 20 s, 40 s, 80 s.
    await queues.enqueue(
      QUEUES.flagChecks,
      'check-job',
      { jobId },
      { jobId, backoff: { type: 'fixed', delay: 20 } },
    );
    await until(async () => (await state('flag-checks', jobId)) === 'failed');
    expect(attempts).toBe(5);
    const failed = await queues.queue(QUEUES.flagChecks).getFailed();
    expect(failed.map((j) => j.id)).toContain(jobId);
    // Logged as failed for good, with the phone number scrubbed.
    const finalLine = logs.find((l) => l.includes('job failed for good') && l.includes(jobId));
    expect(finalLine).toContain('[phone]');
    expect(logs.join('\n')).not.toContain('3001234567');

    // Fixed: retry it (what the admin endpoint does).
    broken = false;
    await ((await queues.queue(QUEUES.flagChecks).getJob(jobId)) as Job).retry('failed');
    await until(async () => (await state('flag-checks', jobId)) === 'completed');
  });

  it('a job with no handler fails at once, without retries', async () => {
    start({ scheduled: { heartbeat } });
    const job = await queues.queue(QUEUES.scheduled).add('no-such-job', {}, { jobId: 'nope' });
    await until(async () => (await state('scheduled', 'nope')) === 'failed');
    expect((await queues.queue(QUEUES.scheduled).getJob(job.id!))!.attemptsMade).toBe(1);
  });
});

describe('stopping', () => {
  it('stopping the worker finishes the current job before exiting', async () => {
    let finished = false;
    start({
      'flag-checks': {
        'check-job': async () => {
          await new Promise((r) => setTimeout(r, 600));
          finished = true;
        },
      },
    });
    const jobId = randomUUID();
    await queues.enqueue(QUEUES.flagChecks, 'check-job', { jobId }, { jobId });
    await until(async () => (await state('flag-checks', jobId)) === 'active');
    await running!.stop();
    running = undefined;
    expect(finished).toBe(true);
    expect(await state('flag-checks', jobId)).toBe('completed');
  });
});

describe('schedules', () => {
  it('match the registry exactly: listed ones are added, unlisted ones removed', async () => {
    await registerSchedules(queues, [
      { id: 'a', queue: QUEUES.scheduled, name: 'heartbeat', every: 60_000 },
      { id: 'b', queue: QUEUES.scheduled, name: 'heartbeat', pattern: '0 2 * * *' },
    ]);
    const ids = async () =>
      (await queues.queue(QUEUES.scheduled).getJobSchedulers()).map((s) => s.key).sort();
    expect(await ids()).toEqual(['a', 'b']);
    await registerSchedules(queues, [
      { id: 'a', queue: QUEUES.scheduled, name: 'heartbeat', every: 60_000 },
    ]);
    expect(await ids()).toEqual(['a']);
  });
});
