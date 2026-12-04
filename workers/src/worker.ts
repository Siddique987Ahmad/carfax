import { bullPrefix, QUEUES, type QueueName, queueConnection } from '@carfax/queue';
import { redactPhoneNumbers } from '@carfax/shared';
import { UnrecoverableError, Worker } from 'bullmq';
import type { Processors, WorkerDeps } from './processors';

export interface RunningWorkers {
  workers: Worker[];
  /** Stops taking new jobs, lets the running ones finish, then disconnects. */
  stop(): Promise<void>;
}

/**
 * Starts one BullMQ worker for each queue that has handlers (workers/01). Retries and backoff come
 * from the job (DEFAULT_JOB_OPTIONS in @carfax/queue); a job name with no handler fails at once,
 * without retries.
 */
export function startWorkers(opts: {
  redisUrl: string;
  keyPrefix: string;
  concurrency: number;
  /** Per-queue overrides, e.g. PDFs one at a time (workers/07). */
  queueConcurrency?: Partial<Record<QueueName, number>>;
  processors: Processors;
  deps: WorkerDeps;
}): RunningWorkers {
  const connection = queueConnection(opts.redisUrl);
  const { logger } = opts.deps;
  const workers: Worker[] = [];

  for (const queueName of Object.values(QUEUES) as QueueName[]) {
    const handlers = opts.processors[queueName] as
      Record<string, (data: unknown, ctx: unknown) => Promise<unknown>> | undefined;
    if (!handlers || Object.keys(handlers).length === 0) continue;
    const worker = new Worker(
      queueName,
      async (job) => {
        const handler = handlers[job.name];
        if (!handler)
          throw new UnrecoverableError(`No handler for "${job.name}" on queue "${queueName}"`);
        return handler(job.data, { ...opts.deps, job });
      },
      {
        connection,
        prefix: bullPrefix(opts.keyPrefix),
        concurrency: opts.queueConcurrency?.[queueName] ?? opts.concurrency,
      },
    );
    worker.on('failed', (job, error) => {
      const final =
        !job || job.attemptsMade >= (job.opts.attempts ?? 1) || error instanceof UnrecoverableError;
      logger[final ? 'error' : 'warn'](
        { queue: queueName, job: job?.name, jobId: job?.id, attempt: job?.attemptsMade },
        `${final ? 'job failed for good' : 'job failed, will retry'}: ${redactPhoneNumbers(error.message)}`,
      );
    });
    worker.on('error', (error) =>
      logger.error({ queue: queueName }, `worker error: ${error.message}`),
    );
    workers.push(worker);
  }
  logger.info({ queues: workers.map((w) => w.name) }, 'workers started');

  return {
    workers,
    async stop() {
      await Promise.all(workers.map((w) => w.close()));
      connection.disconnect();
      logger.info('workers stopped');
    },
  };
}
