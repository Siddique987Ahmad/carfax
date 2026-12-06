import { Queue, type JobsOptions } from 'bullmq';
import Redis from 'ioredis';

/**
 * The background job queues (workers/01), shared by the API (which adds jobs) and the workers (which
 * run them). One queue per kind of work, so a slow PDF can't hold up a bill. Kept out of
 * @carfax/shared, which the garage app also uses and which must not pull in BullMQ or Redis.
 */
export const QUEUES = {
  /** Checks a newly synced job: mileage drop, missing photo, misread odometer… (workers/02). */
  flagChecks: 'flag-checks',
  /** Photo versions and checks (workers/03). */
  photos: 'photos',
  /** WhatsApp and SMS (workers/04, workers/05). */
  messages: 'messages',
  /** Report building (workers/06). */
  reports: 'reports',
  /** Report PDFs (workers/07): their own queue, one at a time, since headless Chrome uses a lot of memory. */
  pdfs: 'pdfs',
  /** Repeating jobs (nightly, monthly), registered in one place: workers/src/schedules.ts. */
  scheduled: 'scheduled',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/**
 * Each queue's jobs: name → data. Data holds ids only, never personal details, because it sits in
 * Redis and shows in the failed list. Later worker plans add their jobs here.
 */
export interface QueueJobs {
  'flag-checks': {
    /** One job (after a sync push, a photo upload, or its photo grace period ending). */
    'check-job': { jobId: string };
    /** Every job of a car, after ops edits or merges it (admin/12, admin/13). */
    'check-car': { carId: string };
    /** Every minute: queues checks for jobs whose queue entry was lost. */
    sweep: Record<string, never>;
  };
  photos: {
    /** One uploaded photo: versions without EXIF, JPEG check, EXIF capture data (workers/03). */
    'process-photo': { photoId: string };
    /** Every minute: queues uploaded photos whose processing was lost. */
    sweep: Record<string, never>;
  };
  messages: {
    /**
     * A `queued` row of the `messages` table (the outbox): built by its kind (a bill or a
     * reminder, workers/05), sent on WhatsApp with SMS fallback (workers/04).
     */
    send: { messageId: string };
    /** Every minute: queues messages still `queued` after 5 minutes. */
    sweep: Record<string, never>;
  };
  reports: {
    /** One report order: its snapshot, once paid or free (workers/06). */
    build: { orderId: string };
    /** Every minute: queues orders ready to build whose queue entry was lost. */
    sweep: Record<string, never>;
  };
  pdfs: {
    /** One built order: its PDF, stored privately, then the buyer's link (workers/07). */
    'render-report': { orderId: string };
  };
  scheduled: {
    heartbeat: Record<string, never>;
    /** Daytime, every 15 minutes: queues due auto reminders as messages (workers/05). */
    'send-due-reminders': Record<string, never>;
    /** Daily: marks sent reminders whose return window passed as `not_returned` (workers/05). */
    'reminder-returns': Record<string, never>;
    /** Nightly: removes data past its retention period, or counts it in dry-run (workers/08). */
    cleanup: Record<string, never>;
    /** Garage trust scores, nightly (admin/15). */
    'trust-scores': Record<string, never>;
    /** Dealers' monthly plan credits, checked daily, added once a month (admin/18). */
    'dealer-credits': Record<string, never>;
    /** Payments with no answer 15 minutes on: ask the provider (api/18). */
    'payment-status': Record<string, never>;
    /** Yesterday's dashboard metrics, nightly (admin/16). */
    'daily-metrics': Record<string, never>;
  };
}

/** The same for every queue, so the API and the workers can't disagree (workers/01). */
export const DEFAULT_JOB_OPTIONS = {
  // 5 tries with growing waits (10 s, 20 s, 40 s, 80 s); then the failed list, for ops to retry.
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  // Failed jobs stay for 30 days, so ops can see and retry them.
  removeOnFail: { age: 30 * 24 * 3600 },
} satisfies JobsOptions;

/** Redis key prefix for BullMQ. Tests give each file its own `keyPrefix`. */
export const bullPrefix = (keyPrefix = '') => `${keyPrefix}bull`;

/** A Redis connection the way BullMQ needs it. */
export function queueConnection(redisUrl: string, options: { failFast?: boolean } = {}) {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null, // BullMQ requires this
    // Producers (the API) fail fast instead of queueing commands while Redis is down.
    ...(options.failFast && { enableOfflineQueue: false }),
  });
}

/** Adds jobs to the queues. Used by the API; the workers have their own side. */
export class QueueClient {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(
    private readonly connection: Redis,
    private readonly prefix: string,
    private readonly defaults: JobsOptions = DEFAULT_JOB_OPTIONS,
  ) {}

  queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, {
        connection: this.connection,
        prefix: this.prefix,
        defaultJobOptions: this.defaults,
      });
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** Adds one job. Give a stable `jobId` (e.g. the record's id): a job with the same id is added only once. */
  enqueue<Q extends QueueName, N extends keyof QueueJobs[Q] & string>(
    queue: Q,
    name: N,
    data: QueueJobs[Q][N],
    options: JobsOptions & { jobId: string },
  ) {
    return this.queue(queue).add(name, data, options);
  }

  /** Adds several jobs of one kind at once. */
  enqueueMany<Q extends QueueName, N extends keyof QueueJobs[Q] & string>(
    queue: Q,
    name: N,
    jobs: { data: QueueJobs[Q][N]; jobId: string }[],
  ) {
    return this.queue(queue).addBulk(
      jobs.map((j) => ({ name, data: j.data, opts: { jobId: j.jobId } })),
    );
  }

  async close() {
    await Promise.all([...this.queues.values()].map((q) => q.close().catch(() => {})));
  }
}
