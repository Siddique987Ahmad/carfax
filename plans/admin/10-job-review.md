# admin/10 — Review a flagged job

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/09, api/07

## Goal
Ops sees everything needed to judge one flagged job on a single screen, and approves or rejects it in a few taps, including on a phone.

## Decisions
- **From api/10:** record each decision in the audit log as `job.approve` or `job.reject` (entity `job`, with the note): the garage's job detail (`GET /v1/jobs/:id`) shows these as review notes. Use `FLAG_DESCRIPTIONS` from `@carfax/shared` for the plain-word flag text.
- **Upload sample images for the seed data first** (from db/08): seeded photo rows point at storage keys under `seed/` with no files behind them. Add a `pnpm db:seed:photos` step that uploads a few sample odometer and before/after images to those keys, so the photo viewer has something to show.
- **Show the evidence together:** the odometer photo (zoomable), the typed reading, the reading from the photo, and the car's mileage timeline with this job highlighted.
- **Every decision needs a note.** `PATCH /admin/jobs/:id` writes the note to the audit log, as in the tech doc.
- **"Approve and next"** moves straight to the next job in the queue, so ops can work through it quickly.
- **Photos load through short-lived signed URLs.** The bucket stays private. Load `display_key` (or `thumb_key` in lists, workers/03); sign `storage_key`, the untouched original, only when ops asks for it. An `invalid_reason` means the file isn't a readable photo: say so instead of a broken image.

- **From admin/09:** the queue's rows already open `/jobs/:id` (`pages/jobs/JobReviewPage.tsx`, a stub to replace). After a decision, refresh the `['flagged-jobs']` and `['flagged-counts']` queries so the list, tabs and menu badge update.

### Decided while building (Dec 5, 2026)
- **Seed photos: `pnpm db:seed:photos`** (run after `db:seed` or `db:seed:demo`; development only). The workers command `dist/seed-photos.js`:
  - draws a sample JPEG for each seeded photo row with sharp. An odometer photo shows the reading the photo was supposed to contain (`ocr_reading`), so a seeded OCR mismatch is visible. Before and after photos are labelled panels.
  - uploads it to the row's `seed/…` key and runs the real `processPhoto()` (workers/03), so the thumbnail and display versions exist.
  - skips rows that are already processed, so it can run again. The dev seed's 2,131 photos took about 3.5 minutes.
- **`GET /v1/admin/jobs/:id`** (`jobs.view`) returns:
  - The job, its car and garage, and its work lines.
  - Photos with **5-minute signed links to the display and thumbnail versions only**, plus `state` (`ready` | `processing` | `invalid` | `not_uploaded`), the photo's reading, its distance from the garage, and the EXIF time.
  - Every flag with `FLAG_DESCRIPTIONS` text and its details.
  - **`carTimeline`**: every job of the car, merged duplicates included (`reportCarIds`), with this job marked.
  - Earlier decisions from the audit log.
  - **`nextFlaggedJobId`**, the next job in the same oldest-first order as the queue.
- **`GET /v1/admin/jobs/:id/photos/:photoId/original`**: a 5-minute link to the untouched original, only on request, **audited** as `photo.view_original`.
- **`PATCH /v1/admin/jobs/:id`** (`jobs.review`, so support can look but not decide) takes `{ decision: 'approve' | 'reject', note, correctedOdometerKm? }`. The note must be 5–1,000 characters. Only a `flagged` or `submitted` job can be decided; otherwise 409. One transaction:
  - It locks the job and sets the status.
  - It resolves **every open flag with `resolved_by` = the reviewer** (workers/02 then never re-checks it).
  - It writes `job.approve` or `job.reject` with the note, `before` and `after` (including which flags were resolved).
  - A correction only applies to an approval.
- **The open question, answered yes:** a corrected reading writes a second entry, **`job.correct`** ("Odometer reading corrected from 61,000 km to 86,100 km."), which the garage's job detail already shows as a review note (api/10). After the commit, `enqueueCarCheck(carId)` re-checks the car's other jobs.
- **UI (`pages/jobs/JobReviewPage.tsx`):**
  - "Why it was flagged" (descriptions and details).
  - **Typed and photo readings side by side**, red when they differ.
  - The photo viewer: tap to open it large, tap again for 2× zoom, an "Original file" button, and a plain message instead of a broken image for an invalid, missing or still-processing photo.
  - The mileage chart (SVG, this job in red, rejected jobs hollow, plus a list).
  - The work lines and bill, before and after photos, and earlier decisions.
  - The page refetches every 4 minutes, before the photo links expire.
- **Decision bar:** a required note, an optional corrected reading with **"Use the photo's reading"**, and Reject, Approve, **Approve and next** (which goes to the next job, or back to the queue when there is none).
  - Reject also moves on to the next job.
  - It's fixed above the bottom menu on phones and sticky on desktop.
  - It only shows for `jobs.review` on jobs that can still be decided.
  - The queue, tab counts and menu badge refresh afterwards.
- **Not checked yet:** "a full review takes under 30 seconds on a phone with real pilot photos" needs real pilot photos and a person timing it. It's left for the pilot.

## Scope
**In:**
- API: `GET /admin/jobs/:id` (job, items, photos as signed URLs, flags, the car's other jobs) and `PATCH /admin/jobs/:id` (`approve` | `reject`, note, optional corrected odometer reading)
- Resolving a job marks all its flags with `resolved_by` and `resolved_at` (workers/02 relies on `resolved_by`: a job with a flag a person resolved is never re-checked, so the automatic checks can't override the decision). A job approved with a corrected reading should then queue `QueueService.enqueueCarCheck(carId)`, since the correction can clear or create mileage drops on the car's other jobs
- UI: photo viewer, readings side by side, mileage chart, work items, garage link, decision bar fixed to the bottom on phones

**Out (later items):**
- Garage-level action after several bad jobs (admin/15)

## Steps
1. Detail endpoint, with signed URLs from the upload service.
2. Decision endpoint: update the job status, resolve its flags and write the audit entry in one transaction.
3. Build the review page: photo viewer, comparison, mileage chart.
4. Decision bar with a required note, and "Approve and next."

## Files and folders touched
- `apps/api/src/admin/jobs.{controller,service}.ts`, `workers/src/seed/photos.ts`, `workers/src/seed-photos.ts`, `apps/admin/src/pages/jobs/{JobReviewPage,PhotoViewer,MileageChart,DecisionBar}.tsx`, `apps/admin/src/lib/jobs.ts`

## Done when
- [x] Approving moves the job to `approved` and clears its flags; rejecting keeps it out of reports
- [x] Each decision appears in the audit log with the note
- [ ] A full review takes under 30 seconds (needs real pilot photos; to check in the pilot) on a phone in a test with real pilot photos

## Open questions
- If ops corrects a misread odometer value, should the garage be told? Proposed: yes, as a note visible in the app later.
