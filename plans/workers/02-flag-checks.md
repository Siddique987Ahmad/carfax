# workers/02 — Job flag checks

Status: done (Nov 28, 2026) · Phase: pre-pilot · Depends on: workers/01, db/03

## Goal
Every synced job is checked automatically and is either approved or flagged for review, so only trustworthy records reach reports. This is the product doc's trust rules turned into code.

## Decisions
- **From api/08:** consume `QUEUES.flagChecks` (`@carfax/queue`, workers/01; register the handler in `workers/src/registry.ts` and the sweeper in `workers/src/schedules.ts`) with BullMQ prefix `${REDIS_KEY_PREFIX}bull`; each entry is `{ jobId }` with the job id as its BullMQ id. **Build the sweeper too:** jobs still `submitted` 5 minutes after `synced_at` get checked, because the API's queueing is best effort. A photo with `uploaded_at` empty is "still uploading" until the 24-hour grace ends. After checking, set the job to `approved` or `flagged`.
- **Runs after each sync push,** once per job, and again for a whole car when ops edits or merges it (admin/12, admin/13).
- **No flags → approved automatically.** Any flag → `flagged` and into the admin queue (admin/09).
- **Checks, with starting thresholds to tune after the pilot:**

| Code | Rule |
|---|---|
| `MILEAGE_DROP` | Reading is lower than an earlier job, or higher than a later job, for the same car. A job can sync days late, so check both sides. |
| `NO_PHOTO` | No odometer photo after a 24-hour grace period, since the photo upload may still be retrying |
| `OCR_MISMATCH` | Reading from the photo differs from the typed value by more than 1% (and more than 100 km). No flag if the photo couldn't be read. |
| `MANY_JOBS_SHORT_TIME` | More than 3 jobs for one car within 7 days |
| `FAR_FROM_GARAGE` | Photo GPS is more than 2 km from the garage's location |

- **Thresholds live in one config file,** so they can be changed without touching the rules.
- **Each check is a small pure function with tests,** separate from the database code.

### Decided while building (Nov 28, 2026)
- **Where it lives:** thresholds in `workers/src/flags/thresholds.ts`; the five rules as pure functions in `workers/src/flags/checks.ts`; `checkAndRecord(db, jobId)` in `workers/src/flags/run.ts` (one transaction, the job row locked, as carfax_app under `withSystem`); the queue handlers in `workers/src/jobs/flag-checks.ts`. The flag codes stay in `packages/shared/src/constants/statuses.ts` (`FLAG_CODES`, `FLAG_DESCRIPTIONS`, already there since db/05), so there is no separate `flags.ts`.
- **Jobs on the `flag-checks` queue:** `check-job { jobId }`, `check-car { carId }` and `sweep` (in `QueueJobs`, `@carfax/queue`). Queue ids: a new job uses its own id; after its photo is processed `<jobId>-processed-<photoId>` (workers/03); the grace re-check `<jobId>-photo-grace`; the sweeper `<jobId>-sweep`; a car re-check `car-<carId>-<random>`, so every edit gets its own run.
- **The ops decision is final.** The checks skip a job that is `rejected`, or that has a flag a person resolved (admin/10 sets `resolved_by`). Every other job can be re-checked, including one the system approved: if a re-check after an edit or merge finds a problem, it goes back to `flagged`.
- **Flags open and close by themselves.** One open flag per code (adding it twice does nothing). When a check passes again (the photo arrived, ops corrected a reading), its open flag is closed with `resolved_at` and no `resolved_by`. A job with no open flags becomes `approved`, also from `flagged`.
- **What counts as the car's history:** its other jobs from every garage that aren't rejected or excluded from reports, ordered by service date, then by when they were logged on the phone (same-day jobs). Odometer-not-working jobs are left out of mileage checks on both sides and need no photo.
- **Waiting for the photo:** a job with no uploaded odometer photo and nothing else wrong stays `submitted` and gets a delayed re-check when the 24 hours end. When the photo arrives, the photo worker checks it and then queues the job's check (workers/03), so most jobs are approved within seconds of their photo arriving. (Built first as an immediate check from the API on upload; workers/03 replaced that, so a job waits until its photo has been checked.)
- **The sweeper** runs every minute (`SCHEDULES`): jobs `submitted` for more than 5 minutes, except those rightly waiting for their photo, up to 500 per run, oldest first.
- **FAR_FROM_GARAGE** needs both the garage's and the photo's location, and ignores GPS less accurate than 500 m (`gpsMaxAccuracyM`). **MANY_JOBS_SHORT_TIME** counts the job plus the car's history within any 7-day window that contains the job.
- **Admin edits and merges** call `QueueService.enqueueCarCheck(carId)` in the API (best effort, like `enqueueFlagChecks`). It is built and tested now; admin/12 and admin/13 call it.
- **Tests** run the worker against a real database and Redis (`workers/test/flag-checks.test.ts`, using `@carfax/db/testing` like the API). The shared test setup that enables the app's database user now skips the change when the user can already log in, and retries if another package is changing it at the same time: db, api and workers tests run in parallel under turbo.

## Scope
**In:**
- The five checks, the approve/flag decision, writing `job_flags`
- Delayed re-check for `NO_PHOTO` after 24 hours
- `checkCar(carId)` job used after edits and merges
- Tests with sample cars covering each rule and late-synced jobs

**Out (later items):**
- Garage-level trust score (admin/15)

## Steps
1. Write the check functions and their tests.
2. Write the job: load the car's jobs in date order, run the checks, update status and flags in one transaction.
3. Enqueue it from the sync endpoint (api/08).
4. Add the delayed `NO_PHOTO` re-check.
5. Add `checkCar`.

## Files and folders touched
- `workers/src/flags/*`, `packages/shared/src/constants/flags.ts`

## Done when
- [x] Each rule has tests that pass, including a job synced out of date order
- [x] A clean job is approved within a minute of syncing (within seconds through the queue, in the tests)
- [x] A job whose photo arrives within 24 hours isn't flagged `NO_PHOTO`
- [x] Editing a reading in admin re-runs the checks for that car (`check-car`, tested at the worker; admin/12 queues it)

## Open questions
- ~~Should a flagged job appear in reports while it waits for review?~~ No: only approved jobs, as in the tech doc (proposed; reports are built in api/17 and workers/06).
