import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';
import { loadServerConfig } from './src/lib/config';

// Fails `next build` (and `next dev`) when a required variable is missing or wrong (web/01).
// Next has already read apps/web/.env (from .env.example via `pnpm env:init`) by now.
loadServerConfig();

const config: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them like the app's own code.
  transpilePackages: [
    '@carfax/api-client',
    '@carfax/i18n',
    '@carfax/report-template',
    '@carfax/shared',
  ],
  poweredByHeader: false,
  // The browser's Sentry needs to know which site it's on (web/11); SITE_ENV itself stays server-only.
  env: { NEXT_PUBLIC_SITE_ENV: process.env.SITE_ENV ?? 'development' },
  reactStrictMode: true,
  // The root layout is under [locale], so unknown addresses use app/global-not-found.tsx (web/02).
  experimental: { globalNotFound: true, agentUpgrade: false },
  // Don't write AGENTS.md into the app on `next dev`.
  agentRules: false,
};

/**
 * Sentry (web/11): source maps are uploaded on deploy when SENTRY_AUTH_TOKEN, SENTRY_ORG and
 * SENTRY_PROJECT are set (Vercel), then deleted from the build so browsers never get them. Without
 * the token (local, CI) nothing is uploaded and the build doesn't need Sentry.
 */
export default withSentryConfig(config, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  widenClientFileUpload: true,
  // Errors only: leave out tracing, replay and debug code, so every page stays light (web/12).
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
    excludeReplayShadowDom: true,
    excludeReplayIframe: true,
    excludeReplayWorker: true,
  },
});
