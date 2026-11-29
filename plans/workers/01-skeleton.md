# workers/01 — Worker skeleton

Status: done (Nov 28, 2026) · Phase: pre-pilot · Depends on: setup/03, db/01

## Goal
A worker process that every background job plugs into, with retries, failure handling and a dashboard, so each later worker plan only adds its own job logic.

## Decisions
- **BullMQ + Redis,** as in the tech doc.
- **One queue per kind of work** (`flags`, `messages`, `reports`, `photos`, `scheduled`), so a slow PDF can't hold up a bill.
- **Every job is safe to run twice.** Jobs use a stable job ID (e.g. `flags:<jobId>`), and handlers check before writing.
- **Retries with backoff** (e.g. 5 attempts). After the last attempt, the job goes to a failed list that ops can see and retry by hand.
- **Same Docker image as the API,** with a different start command (setup/08). Workers use the same Drizzle client from `packages/db`.
- **Ops dashboard:** Bull Board, mounted on the API under `/admin/queues` and restricted to super admins.
- **Scheduled jobs** (nightly, monthly) use BullMQ repeatable jobs. They're registered in one place, so it's clear what runs when.
- **Built with these changes:**
  - **Queue names:** `flag-checks` (kept from api/08, which already queues to it), `photos`, `messages`, `reports`, `scheduled`.
  - **A new package, `@carfax/queue`,** holds the queue names, each job's data type (`QueueJobs`: ids only, never personal details), `DEFAULT_JOB_OPTIONS` (5 tries, exponential backoff from 10 s, completed jobs kept a day, failed jobs 30 days) and the `QueueClient` the API uses to add jobs. Not in `@carfax/shared`, which the garage app uses and which mustn't pull in BullMQ and Redis. The API's queue service now goes through it.
  - **No Bull Board yet:** its web UI needs a browser session, and admin login comes in admin/04–06. Instead the dashboard's backend is built: `GET /v1/admin/queues` (counts per queue, also for alerts), `GET /v1/admin/queues/:queue/failed` (failure reasons scrubbed of phone numbers) and `POST /v1/admin/queues/:queue/jobs/:jobId/retry`, all `@AdminPermission('queues.manage')` (super admins). The admin panel shows them later, with or without Bull Board.
  - **The workers' own Docker image** (`workers/Dockerfile`), built like the API's, instead of one image for both: two packages' dependencies in one image would be bigger and messier.
  - **A job name with no handler fails at once** (no retries); failures are logged with phone numbers scrubbed.
  - **The schedule registry** (`workers/src/schedules.ts`) is applied exactly on start: listed schedules are added or updated, unlisted ones removed. Cron times are Pakistan time.
  - **The example job is useful:** `heartbeat` (every minute) writes the time to Redis; monitoring (setup/10) alerts when it gets old.
  - **Like the API, the workers refuse to start as a table owner** (row-level security, db/06), and `pnpm dev` migrates before starting them.

## Scope
**In:**
- `workers/` package: entry point, queue definitions, a typed `enqueue()` helper used by the API, and graceful shutdown
- Retry and failed-job settings; automatic clean-up of completed jobs
- Scheduler registry
- Bull Board behind the super-admin guard
- Queue depth and failed-count metrics for alerts (setup/10)
- One example job with tests

**Out (later items):**
- Each real job (workers/02–08)

## Steps
1. Create the package and connect to Redis and Postgres.
2. Define the queues and the typed `enqueue()` helper in shared code.
3. Add retry, backoff and clean-up defaults.
4. Add the scheduler registry.
5. Mount Bull Board in the API with the role guard.
6. Write the example job and a test that runs it twice with the same ID.

## Files and folders touched
- `workers/*` (src, test, `Dockerfile`, `tsup.config.ts`), `packages/queue/*`, `packages/shared/src/constants/permissions.ts` (`queues.manage`)
- `apps/api/src/queue/queue.module.ts`, `apps/api/src/admin/*`, `apps/api/test/admin-queues.test.ts`, `turbo.json`

## Done when
- [x] The API can enqueue a job that a worker runs (through the same `QueueClient`)
- [x] A job that keeps failing ends up in the failed list after 5 tries and can be retried from the dashboard (its backend: the admin queue endpoints)
- [x] Running the same job twice changes nothing the second time (a job id added twice runs once; handlers must also be safe to rerun)
- [x] Stopping the worker finishes the current job before exiting (tested, and with the Docker image: SIGTERM, exit code 0)

## Open questions
- None
