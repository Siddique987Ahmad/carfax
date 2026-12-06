import { createPaymentProviders } from '@carfax/payments';
import { createDb } from '@carfax/db';
import { createMessaging } from '@carfax/messaging';
import { bullPrefix, QueueClient, queueConnection } from '@carfax/queue';
import { sql } from 'drizzle-orm';
import Redis from 'ioredis';
import { loadConfig } from './config';
import { createLogger } from './logger';
import { PROCESSORS } from './registry';
import { registerSchedules } from './schedules';
import { PdfRenderer } from './reports/pdf';
import { PhotoStorage, ReportStorage } from './storage';
import { startWorkers } from './worker';

/**
 * The worker process (workers/01): runs every queue's jobs and the schedules. Stops gracefully on
 * SIGTERM/SIGINT: the jobs running at that moment finish first.
 */
async function main() {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const { db, pool } = createDb(config.DATABASE_URL, {
    max: config.WORKER_CONCURRENCY + 2,
    onError: (error) => logger.error(`idle database connection error: ${error.message}`),
  });

  // Like the API: never run as a table owner, which would bypass row-level security (db/06).
  const owned = (
    await db.execute(sql`select count(*)::int as n from pg_tables
    where schemaname = 'public' and tableowner = current_user`)
  ).rows[0] as { n: number };
  if (owned.n > 0)
    throw new Error('DATABASE_URL connects as a table owner; use the app user (carfax_app)');

  const redis = new Redis(config.REDIS_URL);
  const storage = new PhotoStorage(config);
  const reports = new ReportStorage(config);
  const pdf = new PdfRenderer(config.CHROME_PATH);
  const { messenger } = createMessaging(config);
  const queueConn = queueConnection(config.REDIS_URL);
  const queues = new QueueClient(queueConn, bullPrefix(config.REDIS_KEY_PREFIX));
  await registerSchedules(queues);

  const running = startWorkers({
    redisUrl: config.REDIS_URL,
    keyPrefix: config.REDIS_KEY_PREFIX,
    concurrency: config.WORKER_CONCURRENCY,
    queueConcurrency: { pdfs: config.PDF_CONCURRENCY },
    processors: PROCESSORS,
    deps: {
      db,
      redis,
      storage,
      reports,
      pdf,
      messenger,
      publicWebUrl: config.PUBLIC_WEB_URL,
      cleanupEnabled: config.CLEANUP_ENABLED,
      queues,
      payments: createPaymentProviders(config, { webUrl: config.PUBLIC_WEB_URL }),
      logger,
      keyPrefix: config.REDIS_KEY_PREFIX,
    },
  });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info(`${signal}: finishing running jobs, then stopping`);
    await running.stop();
    await queues.close();
    queueConn.disconnect();
    redis.disconnect();
    storage.destroy();
    reports.destroy();
    await pdf.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
