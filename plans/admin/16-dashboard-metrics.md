# admin/16 — Dashboard with the product metrics

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/07, admin/09

## Goal
The home page shows the numbers the product doc uses to decide whether to move to the next phase, so the go/no-go gates are read from real data.

## Decisions
- **"Customers who came back after a reminder" (from api/13):** sent reminders with `returned_job_id` set, divided by sent reminders whose window has closed (due date + 30 days passed).
- **From workers/05:** read it from `reminders.outcome`: `count(*) filter (where outcome = 'returned') / count(*) filter (where outcome is not null)`, per garage. The sync push sets `returned`; the workers' daily `reminder-returns` job sets `not_returned` once the window has closed. Reminders that failed to send (`status = 'failed'`) have no outcome.
- **Track the product doc's metrics table, not vanity numbers:**
  - Active garages (logged at least one job in the last 7 days)
  - Jobs per garage per week
  - Share of jobs with an odometer photo
  - Customers who came back after a reminder (needs workers/05)
  - Report searches that found a history (needs api/15 and web/07)
  - Paying report buyers and dealers
- **Add one number missing from the product doc:** cars with 2 or more records. That's what makes a report worth buying.
- **Show each metric against its target** (pilot month 4 and one city at month 12), so the gate status is visible at a glance.
- **Numbers come from nightly snapshots** (`daily_metrics` table), so the dashboard is fast and trends can be charted.

## Scope
**In:**
- Worker: nightly job writing one row per metric per day (and per city)
- API: `GET /admin/stats?from=&to=&city=` (as in the tech doc)
- UI: metric tiles with target and trend, a jobs-per-day chart, flag queue size, and a city filter
- Metrics that have no data yet show "not live yet" instead of zero

**Out (later items):**
- Revenue numbers (added with admin/17: live from the orders, whole country)

## Steps
1. `daily_metrics` table comes from db/09.
2. Nightly worker, with a backfill command for past days.
3. Stats endpoint.
4. Dashboard tiles and charts.

## Files and folders touched
- `packages/shared/src/metrics.ts`, `packages/db/src/metrics.ts`, `packages/db/src/schema/ops.ts` (`daily_metrics`), `packages/db/migrations/0023_daily_metrics.sql`, `workers/src/{daily-metrics,metrics-backfill}.ts`, `workers/src/jobs/daily-metrics.ts`, `apps/api/src/admin/stats.{service,controller}.ts`, `apps/admin/src/lib/stats.ts`, `apps/admin/src/pages/HomePage.tsx`, `apps/admin/src/pages/dashboard/MetricTile.tsx`; tests in `packages/db/seed/seed.test.ts`, `workers/test/daily-metrics.test.ts`, `apps/api/test/admin-stats.test.ts`, `apps/admin/test/dashboard.test.tsx`

## Done when
- [x] Each tile matches a hand-counted SQL query on seeded data
- [x] Targets from the product doc appear next to each metric
- [x] The dashboard loads in under a second with a year of snapshots

### Decided while building (Dec 5, 2026)
- **Metric names and targets** live in `METRICS` and `METRIC_INFO` in `@carfax/shared`, with the targets copied from the product doc's roadmap table. "Jobs per garage" uses the doc's 10+ and 15+; text targets ("Measure baseline", "First paying dealers") are shown as written.
- **Definitions** (`computeDailyMetrics` in `@carfax/db`, one plain query per metric, for each city with a garage and for `all`). Windows end on the day, in Pakistan dates:
  - **Active garages:** at least one job with a service date in the last 7 days.
  - **Jobs per garage per week:** those jobs ÷ active garages.
  - **Odometer photo share:** jobs with a reading in the last 30 days that have an uploaded odometer photo.
  - **Reminder return rate:** `outcome = returned` ÷ reminders with an outcome, for return windows (due date + 30 days) that closed in the last 90 days.
  - **Paying buyers:** distinct buyers with a priced, paid or delivered order in the last 30 days. Country-wide only, since orders have no city.
  - **Cars with 2 or more records:** the report builder's rule (`REPORTABLE_JOB`, merged cars counted once). Per city, the city of the car's latest record.
  - **Jobs:** jobs with that service date, for the chart.
  - **Report searches that find a history:** not written. Searches aren't logged until api/15 and web/07, so the tile says "Not live yet". So does any metric with no snapshot in the range, never 0. *(Live since api/15, Dec 6, 2026: share of searches in 30 days that found a record, whole country only; run `pnpm metrics:backfill` to fill past days.)*
- **Hand counts:** the seed test checks each metric against a separately written SQL count on the dev seed (for all, and for Lahore), checks that per-city job counts add up to `all`, and checks that writing a day twice keeps one row per metric (db/09's done-when).
- **Worker:** `daily-metrics` runs at 03:45 (after reminder outcomes at 03:30) and writes yesterday and the day before, so late syncs count.
- **Backfill:** `pnpm metrics:backfill [--days=365]` is safe to rerun. On the dev seed it writes 365 days (7,665 rows) in about 45 seconds. Run it after `pnpm db:seed`.
- **API:** `GET /v1/admin/stats?from&to&city` (any team member; the default range is 90 days, at most 800) reads only the snapshots. It returns each metric with its latest value, the value 30 days earlier for the trend, its daily series and both targets, plus live queue sizes (flagged jobs, garages to approve, correction requests). A year of snapshots for three cities is answered in under a second in the API test.
- **UI:** the home page is now the dashboard:
  - Tiles with value, trend, sparkline, and both targets marked met or not met.
  - A jobs-per-day chart and queue counts linking to each queue.
  - A city filter and a 30-day, 90-day or year range, both kept in the URL.
  - The API address card moved off the home page; the health card stays.

## Open questions
- ~~Should targets be editable in the panel, or kept in code?~~ In code (`METRIC_INFO` in `@carfax/shared`), as proposed, until they change often.

## From web/09 (Dec 6, 2026)
- The dashboard shows the pilot survey ("Would you have paid Rs X?") per price asked: `survey` in `GET /v1/admin/stats`, from `report_surveys` (migration 0036).
