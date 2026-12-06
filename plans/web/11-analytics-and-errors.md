# web/11 — Analytics and error tracking

Status: built, not yet checked against real PostHog and Sentry accounts (Dec 6, 2026) · Phase: pilot · Depends on: web/01, web/04

## Goal
We can see how buyers move from search to report and where they drop off, and we hear about errors before users complain.

## Decisions
- **PostHog for analytics and Sentry for errors**, as in the tech doc.
- **Track a short list of events, matching the product doc's questions:**
  - `search` (hit or miss)
  - `preview_view`, `login_start`, `login_done`
  - `report_open`, `pdf_download`, `survey_answer`
  - From web/13 on: `checkout_start`, `payment_success`, `payment_fail`
- **No plates or phone numbers in analytics.** Events carry a hashed car ID at most, matching the product doc's privacy stance.
- **Server-side events for anything about money,** so ad blockers don't hide sales.
- **Consent notice if the lawyer says it's needed** (web/04).

## Scope
**In:**
- PostHog client and server set up, with the event list in one typed file
- Sentry for client and server errors, with source maps uploaded on deploy
- A funnel in PostHog: search → preview → login → report

**Out (later items):**
- Admin dashboard metrics (admin/16 reads from our own database, not PostHog)

## Steps
1. Add the typed event list and a small `track()` helper.
2. Wire the events into the existing pages.
3. Add Sentry with source maps.
4. Build the funnel in PostHog.

## Files and folders touched
- `apps/web/src/lib/analytics.ts` (typed events, `track()`), `src/lib/scrub.ts`, `src/lib/sentry-options.ts`
- `apps/web/src/instrumentation-client.ts`, `src/instrumentation.ts`, `src/app/global-error.tsx`, `next.config.ts` (`withSentryConfig`)
- `src/lib/config.ts`, `.env.example`, `infra/web-deploy.md`, `src/content/legal.ts` (privacy policy)
- Events in `PreviewCard`, `LoginDialog`, `ReportView`, `PdfBox`, `SurveyBox`
- Tests: `apps/web/test/analytics.test.tsx`, `login.test.tsx`, `report.test.tsx`

## Done when
- [ ] Each event in the list fires once per action on staging (tested in unit tests; not checked on staging, which needs the PostHog key)
- [x] No event contains a plate, chassis number or phone number (typed properties are enums, booleans and numbers; URLs scrubbed; tested)
- [ ] A test error shows in Sentry with the right source line (needs a Sentry project and `SENTRY_AUTH_TOKEN` on Vercel)

## Decided while building (Dec 6, 2026)
- **No PostHog SDK.** posthog-js is 56–126 KB gzipped, too heavy for cheap phones (web/12). `track()` posts straight to PostHog's capture API (`/i/v0/e/`) with `fetch` (`keepalive`, no credentials). Does nothing without `NEXT_PUBLIC_POSTHOG_KEY`, never throws.
- **No cookies or storage.** The visitor id is random, per page load, in memory; events set `$process_person_profile: false`. The privacy policy still says "no analytics cookies" and now names PostHog and Sentry as processors. Turn on PostHog's "Discard client IP data" (noted in `infra/web-deploy.md`).
- **No hashed car id either:** events carry only enums, booleans and numbers (`search {kind, found, records}`, `survey_answer {answer, pricePkr}`, …). A hash of a plate is easy to reverse by trying plates.
- **URLs are scrubbed** (`scrubUrl`): `/check/<number>`, `/reports/<id>`, `/s|b/<token>`, `/v/<code>` become placeholders, query strings are dropped, phone numbers masked.
- **Sentry: errors only** (`tracesSampleRate: 0`, no replay, `sendDefaultPii: false`), and `scrubEvent` strips request data, cookies, headers and identifiers from messages and breadcrumbs. Server errors come from `onRequestError`; `global-error.tsx` reports render crashes. Source maps upload only when `SENTRY_AUTH_TOKEN` is set.
- **The browser SDK loads lazily** after the page starts, in its own chunk, so the landing page doesn't carry ~100 KB of Sentry (`bundleSizeOptimizations` also drops tracing and replay code). An error in the first moment before it loads is missed.
- **Money events** (`checkout_start`, `payment_success`, `payment_fail`) are left to web/13, sent by the API.
- **The funnel** (search → preview_view → login_done → report_open) is built in PostHog's UI once the key exists; nothing in code.
- EU cloud by default (`NEXT_PUBLIC_POSTHOG_HOST`); the open question below still stands.

## Open questions
- Use PostHog's EU cloud or self-host? Depends on the lawyer's view of data leaving Pakistan.

## From web/04 (Dec 6, 2026)
- The privacy policy (`apps/web/src/content/legal.ts`) says there are no analytics or advertising cookies. If analytics sets cookies, update it and ask the lawyer about a cookie notice.
