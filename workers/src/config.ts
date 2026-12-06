import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkMessagingConfig, messagingEnv } from '@carfax/messaging';
import { checkPaymentsConfig, paymentsEnv } from '@carfax/payments';
import { z } from 'zod';

// Locally, read the repo's .env (pnpm env:init). Real environments pass variables directly.
const envFile = join(__dirname, '../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    /** The app's database user, carfax_app (db/06), like the API. */
    DATABASE_URL: z.url(),
    MIGRATION_DATABASE_URL: z.url().optional(),
    REDIS_URL: z.url(),
    REDIS_KEY_PREFIX: z.string().default(''),
    /** Jobs run at the same time, per queue. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    /** Photo storage, the same as the API's (api/07): the photo worker reads and writes it (workers/03). */
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().default('auto'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
    S3_BUCKET_PHOTOS: z.string().min(1),
    /** Report PDFs (workers/07), private like photos. */
    S3_BUCKET_REPORTS: z.string().min(1),
    /**
     * Chrome or Chromium for report PDFs (workers/07). Empty: the first one found in the usual
     * places (the image installs Alpine's chromium; on a laptop, Google Chrome).
     */
    CHROME_PATH: z.string().default(''),
    /** PDFs made at the same time. Each headless Chrome page can use a few hundred MB. */
    /**
     * The nightly clean-up (workers/08) only counts what it would delete until this is true: run
     * it for a week on staging and check the counts first.
     */
    CLEANUP_ENABLED: z.stringbool().default(false),
    PDF_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
    /** WhatsApp and SMS, the same settings as the API's (workers/04, @carfax/messaging). */
    ...messagingEnv,
    /** Report payments (api/18): see @carfax/payments. */
    ...paymentsEnv,
    /** The public website, for links in messages (bill pages, api/12). */
    PUBLIC_WEB_URL: z.url().default('http://localhost:3001'),
  })
  .superRefine((c, ctx) => {
    for (const [path, message] of [...checkMessagingConfig(c), ...checkPaymentsConfig(c)])
      ctx.addIssue({ code: 'custom', path: [path], message });
  })
  .refine((c) => c.DATABASE_URL !== c.MIGRATION_DATABASE_URL, {
    message: 'DATABASE_URL must be the app user (carfax_app), not the migration owner',
    path: ['DATABASE_URL'],
  });
export type WorkerConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(): WorkerConfig {
  const parsed = ConfigSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`The workers' environment is incomplete or wrong:\n${problems}`);
  }
  return parsed.data;
}
