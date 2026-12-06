# web/07 — Free preview

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: web/06, web/04

## Goal
After a search, the buyer sees enough to decide whether the full report is worth opening, without the preview giving away the report or helping anyone copy the database.

## Decisions
- **What the preview shows:** make, model and year, whether records exist, and a range for how many (1–2, 3–5, 6+), not the exact count. This responds to the scraping concern in the tech-doc review.
- **No dates, cities, mileage or work types.** Those are the report.
- **"No records" is said plainly,** with the coverage disclaimer (web/04) and the list of covered cities, so the buyer knows it's not a clean bill of health.
- **Rate limits by IP and device,** with a Cloudflare Turnstile check after a few searches, so a script can't check thousands of plates.
- **Unknown numbers create nothing.** Searching a plate we've never seen doesn't add a car to the database.

## Scope
**In:**
- `/check/[number]` page: preview card, button to open the full report, disclaimer
- Calls the API's public search endpoint (`GET /public/search`, as in the tech doc), changed to return a count range
- Turnstile challenge when the API says the limit is reached
- "No records" state with covered cities and the garage sign-up link ("Ask your mechanic to join")

**Out (later items):**
- Opening the full report (web/08, web/09)

## Steps
1. Agree the response shape with the API (count range instead of exact count).
2. Build the preview card and the no-records state.
3. Add the Turnstile flow.
4. Load-test the rate limit with a simple script.

## Files and folders touched
- `apps/web/src/app/[locale]/check/[number]/page.tsx`, `check/[number]/report/page.tsx` (placeholder for web/08)
- `apps/web/src/components/PreviewCard.tsx`, `HumanCheck.tsx` (Turnstile, now also used by the garage sign-up form), `apps/web/src/lib/preview.ts`
- `packages/i18n` `web.preview.*`, `web.check.*`; `scripts/search-load-test.mjs`
- Tests: `apps/web/test/preview.test.tsx`, `apps/api/test/public-search.test.ts`

## Done when
- [x] The preview never shows an exact record count, a date or a city (tested: the range only, and `latestRecordYear` isn't shown)
- [x] A script making 100 searches a minute gets blocked (API test: 20 answers, then 429, even with a valid human-check token)
- [x] Unknown plates don't create car rows (API test)

## Decided while building (Dec 6, 2026)
- **The API needed no change.** api/15 already returns the range. Its `latestRecordYear` isn't shown, because the plan says no dates; the field stays in the API in case we decide otherwise.
- **The preview is fetched by the buyer's browser** (see the web/06 note), so the API's per-IP limits and logging apply to the real buyer. The page itself carries no car data.
- **Human check:** when the API answers 403 `human_check`, the card shows Turnstile (`HumanCheck`) and searches again with the token. Over the hour's limit (429) it says how many minutes to wait. A network failure shows a retry button.
- **Limits are per IP only, not per device.** The API has no device id for the website, and a device id from the browser is easy to fake. Per IP with Turnstile after 5 searches is what's built (api/14, api/15).
- **"Open the full report"** goes to `/check/<number>/report`, a `noindex` placeholder for web/08 (sign-in) and web/09/13 (the report and payment).
- **The car's description is make, model and year;** when none is recorded it says "make and model not recorded".
- **Load test:** `node scripts/search-load-test.mjs [api-url]` sends 100 searches in a minute and fails if more than 20 get answers. It hasn't been run against the dev API, because every search is logged and would skew the search metrics. The same check runs as an API test.
- Checked end to end against the local API in both languages at 360px: a plate with records and an unknown plate.

## Open questions
- Should "no records" offer a "tell me when records appear" option? It would collect phone numbers, so it needs a privacy decision.

## From api/14 (Dec 6, 2026)
- The API checks Cloudflare Turnstile: send the widget's token in the `x-turnstile-token` header. A code request with `audience: web` always needs it; search needs it from the 6th try in an hour. Without a valid token the API answers 403 with `details.reason: 'human_check'`; over a limit, 429 with `details.retryAfterSeconds`.

## From api/15 (Dec 6, 2026)
- `GET /v1/public/search?q=` is built (no sign-in): `{ query, found, car: { make, model, year } | null, records: '1-2' | '3-5' | '6+' | null, latestRecordYear }`. `query` is the normalised plate or chassis to show back ("Showing results for LEA1234"). 3–40 characters, else 400. Over 5 searches an hour from one IP it needs the Turnstile token (403 `human_check`), and over 20 it's 429.

## From web/04 (Dec 6, 2026)
- Put `<CoverageDisclaimer locale={locale} />` (`apps/web/src/components/CoverageDisclaimer.tsx`) under the preview result.

## From web/06 (Dec 6, 2026)
- `/check/[number]` exists (`apps/web/src/app/[locale]/check/[number]/page.tsx`) as a placeholder with `noindex`. It already normalises the number (redirecting other spellings) and knows the kind (`found.kind`). Replace the "results page coming" text with the preview from `GET /v1/public/search?q=`.
- **Call the search from the browser, not the server.** The API limits searches per IP (5 free, then the Turnstile token, 20 an hour). Called from a Vercel server, every buyer would share Vercel's IPs and hit the limit together, and the Turnstile check needs the buyer's own browser anyway. If a server call is wanted later, the API must trust a forwarded client IP from the website only.
- The API logs each search with hit or miss (api/15), so the "searches that find a history" metric starts counting once this page calls it.

