import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkMessagingConfig, messagingEnv } from '@carfax/messaging';
import { checkPaymentsConfig, paymentsEnv } from '@carfax/payments';
import { z } from 'zod';

// Locally, read the repo's .env (pnpm env:init). Real environments pass variables directly.
const envFile = join(__dirname, '../../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    /** The app's database user, carfax_app (db/06). Never the table owner. */
    DATABASE_URL: z.url(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    REDIS_URL: z.url(),
    /** Prefix for every Redis key. Tests give each file its own, so parallel files can't collide. */
    REDIS_KEY_PREFIX: z.string().default(''),
    /** Signs access tokens (api/03). At least 32 random characters; from the secret store in real environments. */
    JWT_SECRET: z.string().min(32),
    /** Keys the HMAC of login codes in Redis, so a stored hash can't be reversed (api/03). */
    OTP_SECRET: z.string().min(32),
    /** Encrypts admins' authenticator-app secrets in the database (admin/05). Keep it in the secret store. */
    TOTP_ENCRYPTION_KEY: z.string().min(32),
    /**
     * How login codes are delivered (workers/04): MESSAGING_PROVIDER (console, memory, live), the
     * WhatsApp Cloud API and SMS gateway settings, and the webhook secrets. See @carfax/messaging.
     */
    ...messagingEnv,
    /** Report payments (api/18): see @carfax/payments. */
    ...paymentsEnv,
    /** Photo storage: Cloudflare R2 in real environments, SeaweedFS locally (setup/03). */
    S3_ENDPOINT: z.url(),
    /**
     * The address phones use to reach storage, if it differs from S3_ENDPOINT (e.g. this computer's
     * LAN IP, so a phone on the same Wi-Fi can upload to local SeaweedFS). Defaults to S3_ENDPOINT.
     */
    S3_PUBLIC_ENDPOINT: z.union([z.literal(''), z.url()]).optional(),
    S3_REGION: z.string().default('auto'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
    S3_BUCKET_PHOTOS: z.string().min(1),
    /** Report PDFs (workers/07); the API only signs short-lived download links. */
    S3_BUCKET_REPORTS: z.string().min(1).default('reports'),
    /** The public website, for links sent to customers (e.g. bill pages, api/12). */
    PUBLIC_WEB_URL: z.url().default('http://localhost:3001'),
    /**
     * Browser apps allowed to call the API from another origin (admin/03), comma-separated, e.g.
     * https://admin.example.pk. Empty outside production: the local admin app (ports 5173, 4173) and website (3001, web/01).
     */
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .pipe(z.array(z.url())),
    /**
     * Cloudflare Turnstile secret (api/14), for the human check on OTP requests from the website
     * and on search. Required in production; empty elsewhere: any non-empty token passes.
     */
    TURNSTILE_SECRET_KEY: z.string().default(''),
    /**
     * How many proxies sit in front of the API (Cloudflare, the load balancer), so `req.ip` is the
     * caller's address for the per-IP limits (api/14). 0 locally.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Empty locally: Sentry is off. */
    SENTRY_DSN: z.union([z.literal(''), z.url()]).default(''),
    /** Only to check the app isn't given the owner's connection by mistake. */
    MIGRATION_DATABASE_URL: z.url().optional(),
  })
  .superRefine((c, ctx) => {
    for (const [path, message] of [...checkMessagingConfig(c), ...checkPaymentsConfig(c)])
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (
      c.MESSAGING_PROVIDER === 'live' &&
      c.WHATSAPP_PHONE_NUMBER_ID &&
      !(c.WHATSAPP_APP_SECRET && c.WHATSAPP_VERIFY_TOKEN)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['WHATSAPP_APP_SECRET'],
        message: 'the delivery webhook needs WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN',
      });
    }
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.TURNSTILE_SECRET_KEY !== '', {
    message: 'the human check (api/14) needs TURNSTILE_SECRET_KEY in production',
    path: ['TURNSTILE_SECRET_KEY'],
  })
  .refine((c) => c.DATABASE_URL !== c.MIGRATION_DATABASE_URL, {
    message:
      'DATABASE_URL must be the app user (carfax_app), not the migration owner: the owner bypasses row-level security',
    path: ['DATABASE_URL'],
  });

export type Config = z.infer<typeof ConfigSchema>;

let cached: Config | undefined;

/** Tests change the environment between apps; this makes the next getConfig() read it again. */
export function resetConfigForTests(): void {
  cached = undefined;
}

/** Reads and checks the environment once. A missing or wrong value stops the API at startup. */
export function getConfig(): Config {
  if (cached) return cached;
  const parsed = ConfigSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`The API's environment is incomplete or wrong:\n${problems}`);
  }
  cached = parsed.data;
  return cached;
}
