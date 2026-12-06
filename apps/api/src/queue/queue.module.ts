import { randomUUID } from 'node:crypto';
import { bullPrefix, QUEUES, QueueClient, queueConnection } from '@carfax/queue';
import { Global, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { getConfig } from '../config';

/**
 * Adds background jobs for the workers, through the shared @carfax/queue client (workers/01).
 * Best effort: the API never fails a request because Redis is down. Anything missed is picked up by
 * a sweeper (e.g. jobs still `submitted` after 5 minutes get their flag check, workers/02).
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly logger = new Logger('Queue');
  private readonly connection = queueConnection(getConfig().REDIS_URL, { failFast: true });
  /** The queues themselves; the admin queue endpoints and tests read them. */
  readonly client = new QueueClient(this.connection, bullPrefix(getConfig().REDIS_KEY_PREFIX));

  constructor() {
    let down = false;
    this.connection.on('error', (error: Error) => {
      if (!down)
        this.logger.warn(`queue connection lost (jobs will be swept later): ${error.message}`);
      down = true;
    });
    this.connection.on('ready', () => (down = false));
  }

  /** Asks the workers to check these jobs (workers/02). One queue entry per job id, so a resend adds nothing. */
  async enqueueFlagChecks(jobIds: string[]): Promise<void> {
    if (jobIds.length === 0) return;
    try {
      await Promise.race([
        this.client.enqueueMany(
          QUEUES.flagChecks,
          'check-job',
          jobIds.map((jobId) => ({ data: { jobId }, jobId })),
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(
        `couldn't queue flag checks for ${jobIds.length} job(s); the sweeper will: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Asks the photo worker to check these uploaded photos and make their smaller versions
   * (workers/03). One queue entry per photo id.
   */
  async enqueuePhotoProcessing(photoIds: string[]): Promise<void> {
    if (photoIds.length === 0) return;
    try {
      await Promise.race([
        this.client.enqueueMany(
          QUEUES.photos,
          'process-photo',
          photoIds.map((photoId) => ({ data: { photoId }, jobId: photoId })),
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(
        `couldn't queue ${photoIds.length} photo(s) for processing; the sweeper will: ${(error as Error).message}`,
      );
    }
  }

  /** Asks the messages worker to send a queued message (workers/04). One queue entry per message. */
  async enqueueMessage(messageId: string): Promise<void> {
    try {
      await Promise.race([
        this.client.enqueue(QUEUES.messages, 'send', { messageId }, { jobId: messageId }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(`couldn't queue a message; the sweeper will: ${(error as Error).message}`);
    }
  }

  /**
   * Asks the workers to re-check every job of a car, after ops edits a job or the car, or merges
   * two cars (admin/12, admin/13). Never deduplicated: each edit gets its own check.
   */
  async enqueueCarCheck(carId: string): Promise<void> {
    try {
      await Promise.race([
        this.client.enqueue(
          QUEUES.flagChecks,
          'check-car',
          { carId },
          { jobId: `car-${carId}-${randomUUID()}` },
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(`couldn't queue the flag re-check for a car: ${(error as Error).message}`);
    }
  }

  /**
   * Asks the workers to build an order's report, or make its PDF (admin/17 "resend"). A fresh queue
   * id each time, so an earlier finished entry doesn't swallow it; the workers skip finished steps.
   * A new order (api/16) passes `jobId: orderId`, so a double submit queues one build.
   */
  async enqueueReport(
    step: 'build' | 'render-report',
    orderId: string,
    opts: { jobId?: string } = {},
  ): Promise<void> {
    const queue = step === 'build' ? QUEUES.reports : QUEUES.pdfs;
    try {
      await Promise.race([
        this.client.enqueue(queue, step as never, { orderId } as never, {
          jobId: opts.jobId ?? `resend-${orderId}-${randomUUID()}`,
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
      ]);
    } catch (error) {
      this.logger.warn(`couldn't queue the report; the sweeper will: ${(error as Error).message}`);
    }
  }

  async onApplicationShutdown() {
    await this.client.close();
    this.connection.disconnect();
  }
}

@Global()
@Module({ providers: [QueueService], exports: [QueueService] })
export class QueueModule {}
