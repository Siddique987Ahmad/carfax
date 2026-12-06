# admin/12 — Correct a car or job record

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/11

## Goal
Ops can fix a wrong make, model, plate or odometer value, and every fix is recorded with who made it, why, and the value before and after.

## Decisions
- **Garage correction requests (api/08b, approved Nov 27, 2026):** list open `job_correction_requests` here, next to the flagged-jobs queue. Approving applies the proposed values through this same audited edit (with the request's message as the note); rejecting needs a reason. The garage sees the outcome on its next sync pull.
- **Edit with a required note,** never silently. The API writes `before`/`after` JSON to `audit_logs`, as in the tech doc.
- **Only a small set of fields can be edited:** car (plate, chassis, make, model, year) and job (odometer reading, service date, work items). Everything else is read-only.
- **Changing a plate to one that already exists is blocked,** with a link to merge instead (admin/13).
- **After an edit, the flag checks run again** for that car, because a corrected reading can create or clear a mileage drop.

## Scope
**In:**
- API: `PATCH /admin/cars/:id` and `PATCH /admin/jobs/:id/fields` with a note
- UI: edit dialogs on the car detail page, a "changed by ops" marker on edited values, and a history of changes per car
- Queue a workers/02 flag check after each edit: `QueueService.enqueueCarCheck(carId)` (built in workers/02), after the transaction commits

**Out (later items):**
- Edits that come from disputes (admin/16 uses this same endpoint)

## Steps
1. Endpoints with field allowlists and Zod validation.
2. Write the audit entry in the same transaction as the change.
3. Check for a duplicate plate or chassis and return a "merge instead" error.
4. Queue the flag re-check.
5. Edit dialogs and the per-car change history.

## Files and folders touched
- `apps/api/src/admin/corrections.{service,controller}.ts`, `apps/api/src/admin/cars.{service,controller}.ts` (history and markers), `apps/api/test/admin-corrections.test.ts`, `packages/shared/src/errors.ts` (`MERGE_INSTEAD`), `apps/admin/src/lib/{cars,corrections}.ts`, `apps/admin/src/pages/cars/{EditCarDialog,EditJobDialog,CarHistory,CarDetailPage}.tsx`, `apps/admin/src/pages/jobs/CorrectionRequestsPage.tsx`, `apps/admin/src/layout/{nav.ts,AppLayout.tsx}`, `apps/admin/test/corrections.test.tsx`

## Done when
- [x] Every edit shows in the car's history with old value, new value, person and note
- [x] Editing to a plate that exists is refused with a link to merge
- [x] Correcting an odometer reading updates the mileage flags

### Decided while building (Dec 5, 2026)
- **Endpoints:**
  - `PATCH /v1/admin/cars/:id` (`cars.edit`) and `PATCH /v1/admin/jobs/:id/fields` (`jobs.review`) accept a required note (5–1000 characters) and only the allowlisted fields. Unknown fields are refused (strict schemas).
  - An edit that changes nothing is refused (400).
  - The audit entry (`car.edit` or `job.correct`) holds only the changed fields, before and after, and is written in the same transaction as the change.
- **Plates:**
  - A corrected plate doesn't overwrite the old one. The old registration is ended with reason `correction`, so searches by the wrong plate still find the car.
  - A plate that another car has now, or a chassis number another car has, is refused with the new error code `MERGE_INSTEAD` (`details.carId`). The dialog links to that car; the merge itself comes with admin/13.
  - A plate another car *had* in the past is allowed (plates move, db/04b).
- **A merged car can't be edited** (409): edit the car it became.
- **Work lines:**
  - Editing replaces all of a job's lines: the old ones are soft-deleted, so the garage's phones pick up the change on their next sync pull.
  - `total_pkr` is recalculated as the sum of part and labour prices.
  - A future service date is refused.
- **The garage sees job corrections:** `job.correct` notes already show on the garage's job (api/10). Ops are told this in the dialog.
- **Flag re-check:** `enqueueCarCheck` runs after every committed car or job edit, and after an approved request that changed something. The API test checks that it was queued; workers/02's tests cover what the check does with the new reading.
- **Garage requests:**
  - A new "Correction requests" page (`/jobs/corrections`) sits in the menu after Cars, with an open-count badge. Its tabs are Open (oldest first), Approved and Declined.
  - Approving applies the proposal through the same job edit, with "Corrected at the garage’s request: <message>" as the edit's note. The garage gets "Fixed as you asked." unless ops write their own note.
  - Declining needs a reason, which the garage sees.
  - A request without proposed values can still be approved; ops fix the job by hand.
  - Approve and decline are audited as `correction.approve` and `correction.reject`.
- **Car page:**
  - "Edit car" and a per-job "Edit" button appear for roles that may edit; support only sees them read-only.
  - A "Changed by ops: Reading" marker appears on corrected values.
  - A History card lists every edit and decision on the car and its jobs: old → new, who, when and the note. It shows the newest 200.

## Open questions
- None
