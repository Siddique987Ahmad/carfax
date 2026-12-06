'use client';

import { publicConfig } from './config';
import { scrubUrl } from './scrub';

/**
 * The events we track (web/11), from the product doc's questions: does search find a history, do
 * people open reports, would they pay. Properties are enums, booleans and numbers only: never a
 * plate, chassis number, phone number, order id or token. Money events (`checkout_start`,
 * `payment_*`) come with web/13 and are sent by the server, so ad blockers don't hide sales.
 */
export interface AnalyticsEvents {
  /** The preview's search finished: did we have a history? */
  search: { kind: 'plate' | 'chassis'; found: boolean; records: '1-2' | '3-5' | '6+' | null };
  /** A preview with records was shown: the funnel's second step. */
  preview_view: { records: '1-2' | '3-5' | '6+' };
  /** A login code was sent. */
  login_start: Record<string, never>;
  /** Signed in with the code (not a silent refresh). */
  login_done: Record<string, never>;
  /** A ready report was shown. */
  report_open: { shared: boolean };
  pdf_download: Record<string, never>;
  survey_answer: { answer: 'yes' | 'maybe' | 'no'; pricePkr: number };
}
export type AnalyticsEvent = keyof AnalyticsEvents;

/**
 * One id per page visit, in memory only: no cookies or storage (the privacy policy says there are
 * no analytics cookies). Moving between pages inside the site keeps it, so the funnel works; a
 * reload starts a new visitor.
 */
let visitor: string | null = null;

/**
 * Sends one event to PostHog's capture API (web/11). No SDK: the official one is 56–130 KB
 * gzipped, too much for a cheap phone, and we only need a handful of events without autocapture,
 * recordings or cookies. Never throws and never blocks the page; does nothing without a key.
 * `keepalive` lets the event finish when the page navigates away (e.g. the PDF download).
 */
export function track<E extends AnalyticsEvent>(event: E, properties: AnalyticsEvents[E]): void {
  if (typeof window === 'undefined') return;
  const { NEXT_PUBLIC_POSTHOG_KEY: key, NEXT_PUBLIC_POSTHOG_HOST: host } = publicConfig();
  if (!key) return;
  visitor ??= crypto.randomUUID();
  const body = JSON.stringify({
    api_key: key,
    event,
    distinct_id: visitor,
    properties: {
      ...properties,
      $current_url: scrubUrl(window.location.href),
      $lib: 'carfax-web',
      // Anonymous events: no person profile, and PostHog doesn't store the IP (project setting).
      $process_person_profile: false,
    },
    timestamp: new Date().toISOString(),
  });
  void fetch(`${host.replace(/\/+$/, '')}/i/v0/e/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
    credentials: 'omit',
  }).catch(() => {});
}
