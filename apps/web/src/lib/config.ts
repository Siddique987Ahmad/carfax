import { z } from 'zod';

/**
 * The website's settings (web/01). `NEXT_PUBLIC_*` values are put into the browser bundle at build
 * time; everything else stays on the server. Loaded by next.config.ts, so a missing or wrong
 * value fails the build instead of a page at runtime.
 */
const PublicConfigSchema = z.object({
  /** The API, e.g. https://api.<domain>.pk. Same parent domain as the site, so cookies just work. */
  NEXT_PUBLIC_API_URL: z.url(),
  /** This site's own address, for canonical links and share URLs. */
  NEXT_PUBLIC_SITE_URL: z.url(),
  /**
   * Cloudflare Turnstile's site key, for the human check before a login code is sent (api/14,
   * web/05). Optional outside production: without it the form sends a placeholder token, which the
   * API accepts only when it has no TURNSTILE_SECRET_KEY either.
   */
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1).optional(),
  /** The garage app's Play Store page (web/05). The link is hidden until the app is listed. */
  NEXT_PUBLIC_GARAGE_APP_URL: z.url().optional(),
  /** PostHog project key (web/11). Without it no analytics are sent. */
  NEXT_PUBLIC_POSTHOG_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_POSTHOG_HOST: z.url().default('https://eu.i.posthog.com'),
  /** Sentry DSN for the website (web/11). Without it errors aren't reported. */
  NEXT_PUBLIC_SENTRY_DSN: z.url().optional(),
});

const ServerConfigSchema = PublicConfigSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** `production` on the live site only: staging and previews must not be indexed. */
  SITE_ENV: z.enum(['development', 'preview', 'staging', 'production']).default('development'),
})
  .refine((c) => c.SITE_ENV !== 'production' || c.NEXT_PUBLIC_SITE_URL.startsWith('https://'), {
    message: 'production must be served over https',
    path: ['NEXT_PUBLIC_SITE_URL'],
  })
  .refine((c) => c.SITE_ENV !== 'production' || c.NEXT_PUBLIC_TURNSTILE_SITE_KEY, {
    message: 'production needs the Turnstile site key',
    path: ['NEXT_PUBLIC_TURNSTILE_SITE_KEY'],
  });

export type PublicConfig = z.output<typeof PublicConfigSchema>;
export type ServerConfig = z.output<typeof ServerConfigSchema>;

function parse<T extends z.ZodType>(
  schema: T,
  env: Record<string, string | undefined>,
): z.output<T> {
  // An empty line in .env (`KEY=`) means not set.
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(set);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`The website's environment is incomplete or wrong:\n${problems}`);
  }
  return result.data;
}

/** Server-side settings (next.config.ts, server components). */
export function loadServerConfig(
  env: Record<string, string | undefined> = process.env,
): ServerConfig {
  return parse(ServerConfigSchema, env);
}

/**
 * Settings the browser may see. Next inlines `process.env.NEXT_PUBLIC_*` only when written out in
 * full, so each one is listed here by name.
 */
export const publicConfig = (): PublicConfig =>
  parse(PublicConfigSchema, {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    NEXT_PUBLIC_GARAGE_APP_URL: process.env.NEXT_PUBLIC_GARAGE_APP_URL,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  });
