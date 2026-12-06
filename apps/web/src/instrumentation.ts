import * as Sentry from '@sentry/nextjs';
import { sentryOptions } from './lib/sentry-options';

/** Server and edge errors (web/11); does nothing without NEXT_PUBLIC_SENTRY_DSN. */
export function register() {
  Sentry.init(
    sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN, process.env.SITE_ENV ?? 'development'),
  );
}

/** Errors while rendering a page or running a route, reported by Next.js itself. */
export const onRequestError = Sentry.captureRequestError;
