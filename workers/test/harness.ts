import { createPaymentProviders, paymentsEnv } from '@carfax/payments';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { schema } from '@carfax/db';
import { createTestDatabase } from '@carfax/db/testing';
import { createMessaging } from '@carfax/messaging';
import { bullPrefix, QUEUES, QueueClient, queueConnection } from '@carfax/queue';
import { and, eq, isNull } from 'drizzle-orm';
import Redis from 'ioredis';
import { createLogger } from '../src/logger';
import type { WorkerDeps } from '../src/processors';
import { PROCESSORS } from '../src/registry';
import { PdfRenderer } from '../src/reports/pdf';
import { PhotoStorage, ReportStorage } from '../src/storage';
import { startWorkers } from '../src/worker';

const envFile = new URL('../../.env', import.meta.url);
if (!process.env.REDIS_URL && existsSync(envFile)) process.loadEnvFile(envFile);

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run pnpm env:init and pnpm services:up`);
  return value;
};
/** The S3 settings from the environment (the repo's .env locally, CI's variables in CI). */
const s3Config = () => ({
  S3_ENDPOINT: env('S3_ENDPOINT'),
  S3_REGION: env('S3_REGION'),
  S3_ACCESS_KEY_ID: env('S3_ACCESS_KEY_ID'),
  S3_SECRET_ACCESS_KEY: env('S3_SECRET_ACCESS_KEY'),
  S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE === 'true',
  S3_BUCKET_PHOTOS: env('S3_BUCKET_PHOTOS'),
  S3_BUCKET_REPORTS: env('S3_BUCKET_REPORTS'),
});
export const testStorage = () => new PhotoStorage(s3Config());
export const testReportStorage = () => new ReportStorage(s3Config());

export async function until<T>(
  check: () => Promise<T | undefined | false>,
  ms = 10_000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

/**
 * The real workers for one test file: its own migrated database (the workers connect as
 * carfax_app, like production), its own Redis prefix, real storage; plus a garage, two users and
 * small factories. Data is set up as the table owner, bypassing row-level security.
 */
export async function startWorkerTest() {
  const redisUrl = process.env.REDIS_URL!;
  const keyPrefix = `test:${randomUUID()}:`;
  const database = await createTestDatabase({ migrated: true });
  const owner = database.db;
  const redis = new Redis(redisUrl);
  const conn = queueConnection(redisUrl);
  const queues = new QueueClient(conn, bullPrefix(keyPrefix));
  const storage = testStorage();
  const reports = testReportStorage();
  // Headless Chrome starts only when a test makes a PDF (CHROME_PATH, or the usual places).
  const pdf = new PdfRenderer(process.env.CHROME_PATH ?? '');
  // Messages are kept in memory; tests read them, or make a channel refuse a number.
  const messaging = createMessaging({
    MESSAGING_PROVIDER: 'memory',
    WHATSAPP_API_VERSION: 'v26.0',
  });
  const deps: WorkerDeps = {
    db: database.app.db,
    redis,
    storage,
    reports,
    pdf,
    messenger: messaging.messenger,
    publicWebUrl: 'https://carfax.test',
    cleanupEnabled: false,
    queues,
    payments: createPaymentProviders(z.object(paymentsEnv).parse({ PAYMENTS_PROVIDER: 'fake' }), {
      webUrl: 'https://carfax.test',
    }),
    logger: createLogger('warn'),
    keyPrefix,
  };
  const running = startWorkers({
    redisUrl,
    keyPrefix,
    concurrency: 2,
    processors: PROCESSORS,
    deps,
  });

  const [user] = await owner
    .insert(schema.users)
    .values({ phone: '+923001112233', name: 'Owner' })
    .returning();
  const [reviewer] = await owner
    .insert(schema.users)
    .values({ phone: '+923001112244', name: 'Ops' })
    .returning();
  const [garage] = await owner
    .insert(schema.garages)
    .values({
      ownerId: user!.id,
      name: 'Test Motors',
      city: 'Lahore',
      status: 'active',
      lat: 31.5609,
      lng: 74.3378,
    })
    .returning();
  const garageId = garage!.id;
  const userId = user!.id;

  let plate = 0;
  async function car() {
    // A car needs a plate or chassis by the end of its transaction.
    return owner.transaction(async (tx) => {
      const [c] = await tx
        .insert(schema.cars)
        .values({ make: 'Toyota', model: 'Corolla' })
        .returning();
      await tx
        .insert(schema.carRegistrations)
        .values({ carId: c!.id, regNo: `FLG${String(++plate).padStart(4, '0')}` });
      return c!.id;
    });
  }

  async function photo(
    jobId: string,
    /** uploaded: in storage and checked by the photo worker; unprocessed: in storage, not yet checked. */
    state: 'uploaded' | 'unprocessed' | 'pending',
    opts: { ocr?: number; kind?: 'odometer' | 'before' | 'after'; takenAt?: Date } = {},
  ) {
    const id = randomUUID();
    const storageKey = `jobs/${garageId}/${jobId}/${id}.jpg`;
    await owner.insert(schema.jobPhotos).values({
      id,
      jobId,
      kind: opts.kind ?? 'odometer',
      storageKey,
      uploadedAt: state === 'pending' ? null : new Date(),
      ...(state === 'uploaded' && {
        processedAt: new Date(),
        thumbKey: storageKey.replace(/\.jpg$/, '.thumb.jpg'),
        displayKey: storageKey.replace(/\.jpg$/, '.display.jpg'),
      }),
      takenAt: opts.takenAt ?? new Date(),
      ocrReading: opts.ocr ?? null,
      lat: 31.561,
      lng: 74.338,
      gpsAccuracyM: 8,
    });
    return id;
  }

  /** A job as a sync push leaves it: `submitted`, with an odometer photo unless told otherwise. */
  async function job(
    carId: string,
    date: string,
    km: number | null,
    opts: {
      photo?: 'uploaded' | 'pending' | 'none';
      syncedAt?: Date;
      status?: 'submitted' | 'approved' | 'rejected';
      ocr?: number;
    } = {},
  ) {
    const [j] = await owner
      .insert(schema.jobs)
      .values({
        carId,
        garageId,
        createdBy: userId,
        serviceDate: date,
        odometerKm: km,
        odometerNotWorking: km === null,
        deviceCreatedAt: new Date(`${date}T10:00:00Z`),
        syncedAt: opts.syncedAt ?? new Date(),
        status: opts.status ?? 'submitted',
      })
      .returning();
    if (km !== null && (opts.photo ?? 'uploaded') !== 'none')
      await photo(j!.id, opts.photo === 'pending' ? 'pending' : 'uploaded', { ocr: opts.ocr });
    return j!.id;
  }

  const statusOf = async (id: string) =>
    (
      await owner
        .select({ status: schema.jobs.status })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, id))
    )[0]!.status;
  const openFlags = async (id: string) =>
    (
      await owner
        .select({ code: schema.jobFlags.code })
        .from(schema.jobFlags)
        .where(and(eq(schema.jobFlags.jobId, id), isNull(schema.jobFlags.resolvedAt)))
    ).map((f) => f.code);

  return {
    owner,
    deps,
    queues,
    storage,
    reports,
    memory: messaging.memory!,
    garageId,
    userId,
    reviewerId: reviewer!.id,
    car,
    job,
    photo,
    statusOf,
    openFlags,
    async close() {
      await running.stop();
      for (const name of Object.values(QUEUES))
        await queues.queue(name).obliterate({ force: true });
      await queues.close();
      conn.disconnect();
      redis.disconnect();
      storage.destroy();
      reports.destroy();
      await pdf.close();
      await database.drop();
    },
  };
}
export type WorkerTest = Awaited<ReturnType<typeof startWorkerTest>>;
