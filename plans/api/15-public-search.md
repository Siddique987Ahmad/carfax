# api/15 — Public search and free preview

Status: done (Dec 6, 2026) · Phase: pilot (free reports) · Depends on: api/06, api/14

## Goal
A buyer types a plate or chassis number and learns, for free, whether we have a history for that car, enough to decide whether to buy the report.

## Decisions
- **`GET /public/search?q=`** (tech doc).
- **Show as little as needed** (the tech doc's preview showed an exact record count, which helps scrapers map the database):
  - `found: false` → "No records yet."
  - `found: true` → make, model, year, and a **range** of records ("1–2", "3–5", "6+") and the year of the latest record.
- **Only approved, non-excluded jobs count**, the same rule as the report.
- **No garage names, cities of individual jobs, or customer data** in the preview.
- **Every search is logged** (`search_logs`: normalised query, found yes/no, city if known, time, no IP stored beyond 30 days). This gives the product doc's gate metric "searches that find a history" (admin/16).
- **Rate limited and protected by Turnstile** (api/14).

## Scope
**In:**
- `GET /public/search`
- DB: `search_logs` — add to db: reports tables
- Preview query that matches the report builder's rules

**Out (later items):**
- Search page (web), report orders (api/16)

## Steps
1. Normalise the query with the shared helpers; look up by plate, chassis and aliases (api/06).
2. Count approved, non-excluded jobs; map the count to a range.
3. Write the search log row.
4. Tests: unknown plate, known plate, plate with only flagged jobs (counts as not found), privacy test.

## Files and folders touched
- `apps/api/src/public/*` (`GET /v1/public/search`), `packages/db/src/schema/reports.ts` (`searches`, migration 0029), `packages/db/src/metrics.ts`, `packages/shared` (metric info, `RETENTION_DAYS.searchIpHash`), `workers/src/cleanup/*`, dev seed; tests `apps/api/test/public-search.test.ts`, `workers/test/cleanup.test.ts`, `packages/db/seed/seed.test.ts`

## Done when
- [x] A plate with approved jobs shows make, model, year and a record range
- [x] A plate with only flagged or excluded jobs shows "no records"
- [x] Every search appears in `search_logs` and the hit-rate number in admin/16 matches

### Decided while building (Dec 6, 2026)
- **The table is db/11's `searches`, not `search_logs`:** one log, the name the db plan already used. Columns: `query_normalised`, `matched_by` (`plate`, `chassis` or null), `car_id`, `found`, `records_count`, `ip_hash`, `created_at`. System-only row security.
- **No city:** we don't know where the searcher is, so the hit rate is country-wide only (null for each city). Storing the matched car's city would only describe the hits, not the misses.
- **Matching:** the query is normalised (`identifierSearchKey`); it's a plate the car has *now* (a past plate may belong to another car), else a chassis number. Counted with `countReportRecords` and shown with `recordCountRange`, the report builder's own rules, across merged cars.
- **Response:** `{ query, found, car: { make, model, year } | null, records: '1-2' | '3-5' | '6+' | null, latestRecordYear }`. A known car with nothing reportable looks exactly like an unknown plate ("No records yet"), so the preview doesn't reveal which cars we have. A test checks that no garage, city, date or customer appears.
- **IP:** stored only as an HMAC (keyed with `OTP_SECRET`); the nightly cleanup (workers/08) clears it after 30 days (`RETENTION_DAYS.searchIpHash`). The rows themselves stay for the metric.
- **Signed out is fine** (the open question): `@Public()`, with `@RateLimit('search')` (20 per IP per hour, Turnstile from the 6th).
- **Hit rate:** the nightly metrics now write `report_search_hit_rate`: the share of searches in the last 30 days (Pakistan dates) that found a record. The dev seed adds 240 searches over 60 days, about 60% hits, and the seed test checks the metric against a hand count.

## Open questions
- ~~Show the preview to signed-out visitors?~~ Yes, with Turnstile (decided Dec 6, 2026).

## From workers/06 (Dec 5, 2026)
- Count with `countReportRecords(tx, carId)` from `@carfax/db` (the report builder's own rule, `REPORTABLE_JOB`, across merged cars) and show `recordCountRange(count)` from `@carfax/shared`.

## From api/14 (Dec 6, 2026)
- Put `@RateLimit('search')` on the search route: 20 per IP per hour, and from the 6th try a Turnstile token in `x-turnstile-token` (403 with `details.reason: 'human_check'` without one). The limits are in `apps/api/src/common/throttle/limits.ts`.
