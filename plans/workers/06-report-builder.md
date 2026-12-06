# workers/06 — Report builder

Status: done (Dec 5, 2026; the API's order endpoints, api/16 and api/18, will queue its job) · Phase: pilot (free reports) · Depends on: workers/02, db/04

## Goal
After payment, the worker builds a car's history report from trustworthy records only and saves it as a fixed snapshot, so the report a buyer paid for never changes underneath them.

## Decisions
- **What goes in:** approved jobs only, excluding jobs marked `excluded_from_reports` (admin/15). Jobs with an open dispute are included but marked "under review" (admin/19).
- **What never goes in** (product doc privacy rules):
  - customer names or phones
  - photos
  - the full chassis number (last 4 characters only)
  - the garage name, unless the garage chose to show it
- **Snapshot as JSON** on the order (`report_orders.snapshot`), with the date it was built. The web page and the PDF are both made from this snapshot.
- **Built from `cars`, `jobs` and `job_items` only,** as in the tech doc, so personal data can't leak in by accident.
- **Includes:**
  - the mileage timeline, with rollback warnings
  - the service and repair list (date, work type, city)
  - body-work flags (denting, painting, panel replacement)
  - the product doc's statement that the report shows only what partner workshops recorded
- **Free preview** (web/07) uses the same builder in a "count only" mode.

### Decided while building (Dec 5, 2026)
- **`report_orders` was built here, ahead of the rest of db/11** (migration 0017): the columns db/11 lists except `dealer_account_id` (db/12 adds it with dealer accounts). The snapshot column is `report_snapshot` (jsonb, typed `ReportSnapshot`) with `built_at`; a check keeps them set together. `searches`, `payments` and `payment_callbacks` stay in db/11.
- **The snapshot type** is `ReportSnapshotSchema` in `packages/shared/src/report-snapshot.ts` (version 1): `car` (make, model, year, current plate, `chassisLast4`), `summary` (records, first and last date, last reading, counts of rollbacks, body work and records under review), `mileage` (date, km), `rollbacks` (a reading below the highest earlier one, with that one), and `services` (job id, date, km, sorted work types, city code, garage name or null, `bodyWork`, `underReview`). No texts: the page and PDF take the "only what partner workshops recorded" statement from i18n. Every object is strict, and the builder parses its own output, so an extra field fails the build.
- **Which jobs:** `REPORTABLE_JOB` in `@carfax/db` (approved and not `excluded_from_reports`), across the car and every car merged into it (`reportCarIds`, following `merged_into_id` both ways), so a report ordered for a merged duplicate shows the merged history. `countReportRecords` uses the same rule for the free preview (api/15, web/07), with `recordCountRange` in shared for its 0 / 1-2 / 3-5 / 6+ range.
- **Read from `cars`, `car_registrations`, `jobs`, `job_items` (work types only) and the garage's city and name.** Never customers, photos, prices, notes, item descriptions or part names (free text can hold names).
- **Garage name:** new `garages.show_name_in_reports` (off by default). The garage-facing switch comes with garage-app/14 settings.
- **Disputes don't exist yet** (db/12): `underReview` is always false until admin/19 sets it from open disputes. *(Done with admin/19, Dec 6, 2026: true for a job with an open dispute.)*
- **When it builds:** `reports` / `build { orderId }` for a `paid` order, or a free one (`pending`, price 0). It builds once, under a row lock; a built order is never rebuilt (`already_built`), so a correction means a new order. `report-sweep` every minute builds orders ready for 30 seconds without a report, which is also how orders get built until api/16 queues the job itself. The order's status isn't changed here: workers/07 marks it `delivered` with the PDF.

## Scope
**In:**
- Builder function and its tests, including a privacy test that fails if any customer field appears
- Job triggered by confirmed payment (api/18) or a free report order
- Snapshot saved to the order; then the PDF job is queued (workers/07)

**Out (later items):**
- PDF rendering and delivery (workers/07), report web page (web/09)

## Steps
1. Define the snapshot type in `packages/shared`.
2. Write the builder and tests with sample cars (clean, rollback, accident, disputed).
3. Write the privacy test.
4. Add the job and connect it to payment confirmation.

## Files and folders touched
- `workers/src/reports/build.ts`, `packages/shared/src/report-snapshot.ts`, `packages/db` (`snapshot` column)

## Done when
- [x] A paid order gets its snapshot within a minute (queued: seconds; missed: the sweeper, within about 90 seconds)
- [x] Rejected, flagged and excluded jobs never appear; ~~disputed ones are marked~~ the `underReview` field is ready for admin/19
- [x] The privacy test passes and fails if a customer field is added (`workers/test/reports.test.ts`: planted secrets, and the exact field list)
- [x] Later edits to the car don't change an existing snapshot

## Open questions
- Should a buyer get a free refresh if new records are added within, say, 30 days? Proposed: decide after launch.

## From api/20 (Dec 6, 2026)
- `buildReportSnapshot` moved to `packages/db/src/report-snapshot.ts` (the API builds owners' records with it); `workers/src/reports/build.ts` re-exports it. It takes `{ until }` to stop at a date.
