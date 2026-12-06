# db/09 — Spot-checks and daily metrics

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: db/03, db/05

## Goal
Tables for the ops work that starts once real garages are logging: recording spot-check visits, and storing daily numbers for the dashboard.

## Decisions
- **`garage_spot_checks`** (admin/15): one row per visit, with who went, the result and notes. This is the paper trail behind the product doc's "spot-checked and can be removed."
- **`daily_metrics`** (admin/16): one row per date, city and metric, written by a nightly worker. Dashboards read these snapshots instead of counting live tables.
- **City `'all'` for totals,** instead of an empty value, so the unique key works simply.
- **Metric names are text checked by Zod** against a list in `packages/shared`, so adding a metric needs no migration.

## Scope
**In:**
- Enum `spot_check_result` (`ok`, `issues`, `removed`)
- `garage_spot_checks` (id, garage_id, visited_at, visited_by, result, notes, created_at)
- `daily_metrics` (date, city, metric, value NUMERIC, created_at); primary key date + city + metric, so a rerun overwrites instead of duplicating
- Zod schemas and the metric name list

**Out (later items):**
- The trust-score and metrics workers (admin/15, admin/16)

## Steps
1. Write the schema files and generate the migration.
2. Add the metric list to `packages/shared`.
3. Add sample rows to the `dev` seed (db/08).

## Files and folders touched
- `packages/db/src/schema/ops.ts`, `packages/db/migrations/*`, `packages/shared/src/metrics.ts`, `packages/db/seed/*`

## Done when
- [x] Writing the same day's metric twice keeps one row with the latest value
- [x] A spot-check can't point at a garage or user that doesn't exist

### Decided while building (Dec 5, 2026)
- `garage_spot_checks` was built with admin/15 (migration 0022): system-only row-level security, so garages never see visits.
- `daily_metrics` was built with admin/16 (migration 0023). `value` may be null when a metric has nothing to measure that day. The metric list is `METRICS` in `packages/shared/src/metrics.ts`.
- **No seed rows:** the dev seed writes none. The real calculation fills the table: `pnpm metrics:backfill` after `pnpm db:seed`, so the sample numbers are never made up.

## Open questions
- None
