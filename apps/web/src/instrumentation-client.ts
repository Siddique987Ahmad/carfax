import { sentryOptions } from './lib/sentry-options';

// Browser errors (web/11). Does nothing without NEXT_PUBLIC_SENTRY_DSN. The SDK is loaded after the
// page starts, in its own chunk, so it doesn't add ~100 KB to every page on a cheap phone (web/12).
// An error in the first moment before it loads is missed; that's the trade.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  void import('@sentry/nextjs').then((Sentry) =>
    Sentry.init({
      ...sentryOptions(dsn, process.env.NEXT_PUBLIC_SITE_ENV ?? 'development'),
      // No replay or tracing integrations: errors only.
      integrations: [],
    }),
  );
}
