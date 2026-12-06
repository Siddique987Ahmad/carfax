# admin/09 — Flagged jobs queue

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/02, admin/06, workers/02

## Goal
Ops has one queue of every job the automatic checks flagged, so nothing suspicious reaches a report unseen.

## Decisions
- **Oldest first.** A flagged job stays out of reports until reviewed, so waiting jobs cost the most.
- **Group by flag code:** `MILEAGE_DROP`, `NO_PHOTO`, `OCR_MISMATCH`, `MANY_JOBS_SHORT_TIME`, so ops can work through one kind at a time.
- **Count shown in the navigation,** so the queue is hard to ignore.

### Decided while building (Dec 5, 2026)
- **`GET /v1/admin/jobs/flagged`** (`jobs.view`: all team roles).
  - Query: `code` (one of `FLAG_CODES`), `garageId`, `city`, `page`, `pageSize` (default 25, at most 100).
  - Each item has the job (service date, plate, odometer), the car, the garage, its **open** flag codes, and `flaggedAt`.
  - **"Waiting" and the order count from the job's oldest open flag** (the sync time if it has none). Oldest is first. Resolved flags aren't shown.
  - It's one query: a lateral aggregate over `job_flags` per job, with `count(*) over ()` for the total.
- **`GET /v1/admin/jobs/flagged/counts`**: `{ total, byCode }`, with the same garage and city filters. A job with two flags counts under both codes, so the code counts can add up to more than the total. Each code's count equals that code's list total (tested).
- **More codes than the plan's four:** all of `FLAG_CODES`, including `FAR_FROM_GARAGE` and `PHOTO_METADATA_MISMATCH` from workers/03. Tabs only show codes that have jobs (plus All and the selected tab).
- **Target review time (the open question): 24 hours.** An older wait is shown in amber (`REVIEW_TARGET_HOURS`).
- **Garage filter:** clicking the garage in a row narrows the list to it, shown as a "Garage: …" chip that clears it. There's no garage dropdown, since a list of every garage doesn't scale. City is in the `FilterBar`.
- **Menu badge:** a red count on "Flagged jobs" in the sidebar and on the phone's bottom bar, refreshed every minute, only for roles with `jobs.view`. The list and tab counts also refresh every minute.
- **Rows open `/jobs/:id`,** a stub until admin/10.
- **Seed check:** the dev seed has 110 flagged jobs (NO_PHOTO 42, MILEAGE_DROP 30, OCR_MISMATCH 30, MANY_JOBS_SHORT_TIME 8), all with open flags, so they show in the queue.

## Scope
**In:**
- API: `GET /admin/jobs/flagged?code=&garage=&city=&page=` (as in the tech doc), returning job, car, garage, flag codes and age
- API: `GET /admin/jobs/flagged/counts` for the navigation badge and tabs
- UI: queue with tabs per flag code, garage and city filters, and each row's age ("waiting 2 days")

**Out (later items):**
- Reviewing a single job (admin/10)

## Steps
1. Query jobs with status `flagged` and unresolved flags, joined to car and garage.
2. Add the list and count endpoints.
3. Build the queue page and the navigation badge (refreshed every minute).

## Files and folders touched
- `apps/api/src/admin/jobs.{controller,service}.ts`, `apps/admin/src/pages/jobs/{FlaggedJobsPage,JobReviewPage}.tsx`, `apps/admin/src/lib/jobs.ts`, `apps/admin/src/layout/{nav.ts,AppLayout.tsx}` (badge)

## Done when
- [x] Seeded flagged jobs appear, oldest first, with the right flag codes
- [x] Tab counts and the navigation badge match the list
- [x] Each row opens the job review page (a stub until admin/10)

## Open questions
- Target review time (e.g. within 24 hours)? It could be shown as a warning colour on old rows.
