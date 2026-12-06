import type { ErrorEvent } from '@sentry/nextjs';
import { scrubText, scrubUrl } from './scrub';

/**
 * Removes plates, tokens and phone numbers from an error report (web/11), like the API's
 * `beforeSend` (api/01): URLs are scrubbed, request bodies, cookies and query strings dropped.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
  if (event.request) {
    if (event.request.url) event.request.url = scrubUrl(event.request.url);
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    delete event.request.headers;
  }
  for (const crumb of event.breadcrumbs ?? []) {
    if (crumb.message) crumb.message = scrubText(crumb.message);
    const data = crumb.data as Record<string, unknown> | undefined;
    for (const key of ['url', 'from', 'to'])
      if (data && typeof data[key] === 'string') data[key] = scrubUrl(data[key] as string);
  }
  if (event.transaction) event.transaction = scrubUrl(event.transaction);
  return event;
}

/** Settings shared by the browser, server and edge setups. Off without a DSN. */
export const sentryOptions = (dsn: string | undefined, environment: string) => ({
  dsn,
  enabled: Boolean(dsn),
  environment,
  sendDefaultPii: false,
  // Errors only: no performance tracing or session replay, to keep the page light.
  tracesSampleRate: 0,
  beforeSend: scrubEvent,
});
