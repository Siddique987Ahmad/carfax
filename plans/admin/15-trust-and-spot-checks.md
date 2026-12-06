# admin/15 — Garage trust score and spot-checks

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/08, admin/10

## Goal
Ops can see which garages look suspicious and plan spot-check visits, as the product doc's trust rules require ("many jobs, no photos, same car repeatedly").

## Decisions
- **The trust score is calculated, not typed.** It starts at 100 (as in the tech doc's `garages.trust_score`) and drops with rejected jobs, flags per 100 jobs, missing photos and GPS far from the garage. The formula lives in one function so it can be tuned.
- **The score is a ranking for ops, not an automatic ban.** Only a person suspends a garage.
- **Spot-check log:** record each visit (date, who, result, notes), so the product doc's "spot-checked and can be removed" has a paper trail.
- **When a garage is removed,** ops decides whether its past approved jobs stay in reports. The decision is audited.

## Scope
**In:**
- Worker: recalculate scores nightly
- DB: `garage_spot_checks` (garage_id, visited_at, visited_by, result: ok | issues | removed, notes); `jobs.excluded_from_reports` boolean
- API: `GET /admin/garages/risk` (lowest scores and the reasons), spot-check endpoints, and "exclude this garage's jobs from reports"
- UI: risk list with reasons ("38% of jobs flagged in 30 days"), spot-check form and history on the garage page

**Out (later items):**
- None

## Steps
1. Score function, with tests on sample garages.
2. Nightly worker job.
3. Spot-check table from db/09 and the exclusion flag from db/05; the report builder honours the flag.
4. Risk list and spot-check UI.

## Files and folders touched
- `packages/shared/src/trust-score.ts` (+ test), `packages/db/src/trust.ts`, `packages/db/src/schema/ops.ts`, `packages/db/migrations/0022_garage_spot_checks.sql`, `packages/db/seed/dev.ts` (a suspicious garage), `workers/src/trust-score.ts`, `workers/src/jobs/trust-scores.ts`, `workers/src/schedules.ts`, `packages/queue` (job type), `apps/api/src/admin/garage-trust.{service,controller}.ts`, `apps/admin/src/lib/trust.ts`, `apps/admin/src/pages/garages/{RiskPage,TrustCard}.tsx`; tests in `packages/shared`, `packages/db/seed`, `workers/test/trust-score.test.ts`, `apps/api/test/admin-trust.test.ts`, `apps/admin/test/{risk,garage-detail}.test.tsx`

## Done when
- [x] A seeded garage with many flags appears at the top of the risk list with readable reasons
- [x] A spot-check visit can be logged and shows on the garage page
- [x] Excluded jobs don't appear in the report preview (admin/11)

### Decided while building (Dec 5, 2026)
- **One formula** (`trustScore` in `@carfax/shared`, with `TRUST_WEIGHTS`), shared by the nightly worker and the API. It starts at 100 and takes off a capped penalty per sign, all from the last 30 days by sync time:
  - rejected rate (up to −40)
  - flagged rate (up to −30)
  - jobs with a reading but no uploaded odometer photo (up to −20)
  - odometer photos taken over 2 km from the pin, using GPS or else EXIF (up to −20)
  - the same car repeatedly: only the share of jobs on one car above 20%, and only with at least 10 jobs (up to −15)
  - Rates aren't judged under 5 jobs, so a new garage isn't punished for one bad week.
- **The counts** come from one query (`garageRiskStats` in `@carfax/db`).
- **Nightly worker:** `trust-scores` runs at 04:00 on the `scheduled` queue and saves only scores that changed. Suspended garages keep their last score.
- **Risk list:** `GET /v1/admin/garages/risk` works out scores and reasons live (and also returns the saved score), lowest first, with the last visit. Suspended garages aren't listed. It's opened from "Garages to check" on the Garages page.
- **Spot-checks:**
  - **Table:** `garage_spot_checks` from db/09 was built here (the `daily_metrics` half of db/09 waits for admin/16). Row-level security is system-only, so garages never see visits.
  - **Logging:** `POST …/spot-checks` (`garages.manage`, audited as `garage.spot_check`). A visit can't be dated in the future.
  - **Removal:** a `removed` result suspends the garage in the same transaction (audited as `garage.suspend`). It requires `excludeJobs`, so ops must say whether its past jobs stay in reports.
- **Report exclusion:**
  - `POST …/report-exclusion {exclude, reason}` marks all the garage's jobs `excluded_from_reports`.
  - Putting them back un-marks only the jobs the last garage-wide exclusion marked (their ids are kept in the audit entry), never jobs excluded one by one.
  - Reports already built don't change (snapshots, workers/06). The admin/11 preview follows the flag, and the test checks it.
- **Dev seed:** the busiest active garage of the month now has 40% of its recent jobs without a photo (flagged NO_PHOTO), and most of its other odometer photos are 8 km away. A seed test checks that it ranks first by a clear margin. Run `pnpm db:reset` to get it.

## Open questions
- Score weights: start simple and tune after the pilot with real data.
