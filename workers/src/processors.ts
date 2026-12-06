import type { PaymentProvider } from '@carfax/payments';
import type { PaymentProviderName } from '@carfax/shared';
import type { Db } from '@carfax/db';
import type { Messenger } from '@carfax/messaging';
import type { QueueClient, QueueJobs, QueueName } from '@carfax/queue';
import type { Job } from 'bullmq';
import type Redis from 'ioredis';
import type { Logger } from 'pino';
import type { PdfRenderer } from './reports/pdf';
import type { BucketStorage, PhotoStorage } from './storage';

/** What every job handler gets: the database (as carfax_app), Redis, the queues, storage and a logger. */
export interface WorkerDeps {
  db: Db;
  redis: Redis;
  storage: PhotoStorage;
  /** The private reports bucket, for PDFs (workers/07). */
  reports: BucketStorage;
  /** Headless Chrome, for report PDFs (workers/07). */
  pdf: PdfRenderer;
  /** WhatsApp first, SMS fallback (workers/04). */
  messenger: Messenger;
  /** The nightly clean-up deletes for real; otherwise it only counts (workers/08). */
  cleanupEnabled: boolean;
  /** The public website, for links in messages. */
  publicWebUrl: string;
  queues: QueueClient;
  /** Report payment providers, for the status check of stuck payments (api/18). */
  payments: Partial<Record<PaymentProviderName, PaymentProvider>>;
  logger: Logger;
  /** The Redis key prefix (tests give each file its own). */
  keyPrefix: string;
}

export type Handler<D> = (data: D, ctx: WorkerDeps & { job: Job }) => Promise<unknown>;

/**
 * Job handlers, by queue and job name. Every handler must be safe to run twice (a retry, or the same
 * job id added again): check before writing.
 */
export type Processors = {
  [Q in QueueName]?: { [N in keyof QueueJobs[Q]]?: Handler<QueueJobs[Q][N]> };
};
