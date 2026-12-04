# workers — background jobs

Code: `workers/`. Stack: BullMQ + Redis, the same Docker image as the API, Drizzle through `packages/db`. Messaging lives in `packages/messaging` (shared with the API for OTPs). Queue names, job types and defaults live in `packages/queue` (workers/01).

Each plan can be built and tested on its own. Build them one at a time, in this order. Statuses: `planned` → `in progress` → `done`.

## Pre-pilot
| # | Plan | Status |
|---|---|---|
| 01 | [Worker skeleton](01-skeleton.md) | done |
| 02 | [Job flag checks](02-flag-checks.md) | done |
| 03 | [Photo processing](03-photo-processing.md) | done |
| 04 | [Messaging: WhatsApp, SMS and bills](04-messaging.md) | in progress (code done; waiting for accounts) |

## During the pilot
| # | Plan | Status |
|---|---|---|
| 05 | [Service reminders and return tracking](05-reminders.md) | in progress (code done; waiting for Meta template approval) |
| 08 | [Data retention and clean-up](08-retention-cleanup.md) | in progress (code done; dry run on staging first) |
| 06 | [Report builder](06-report-builder.md) | done |
| 07 | [Report PDF and delivery](07-report-pdf.md) | in progress (code done; refunds wait for api/18) |

## Reports launch
| # | Plan | Status |
|---|---|---|

## Scheduled jobs owned by other plans
These run on the worker scheduler (01) but are planned elsewhere:
- Nightly garage trust score: [admin/15](../admin/15-trust-and-spot-checks.md)
- Nightly `daily_metrics` snapshots: [admin/16](../admin/16-dashboard-metrics.md)
- Monthly dealer credits: [admin/18](../admin/18-dealer-accounts.md)

## Database changes these plans add
- `job_photos`: storage keys for thumbnail and display versions (03)
- `messages` table and WhatsApp opt-outs (04, 05)
- `reminders` table details: due date, mode, sent_at, outcome (05)
- `report_orders.report_snapshot` JSON column (06; the table was built with it, ahead of db/11)
