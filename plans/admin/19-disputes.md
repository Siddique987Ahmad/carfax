# admin/19 — Owner disputes

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: admin/12, web/17

## Goal
When a car owner reports a wrong entry, the team reviews it, fixes or rejects it, and tells the owner the outcome. The product doc promises this.

## Decisions
- **Open disputes stay in a queue, oldest first,** like flagged jobs.
- **While a dispute is open,** the disputed job is marked "under review" in reports (still shown, with a note), so a buyer isn't misled either way.
- **The fix uses the correction tools from admin/12,** linked to the dispute, so every change has a reason.
- **The owner is told the result** by WhatsApp or SMS.

## Scope
**In:**
- DB: `disputes` (car_id, job_id, user_id, message, status: open | fixed | rejected, resolution_note, resolved_by, resolved_at, created_at)
- API: `GET /admin/disputes`, `GET /admin/disputes/:id`, `POST /admin/disputes/:id/resolve`
- UI: queue, dispute detail beside the job and car record, and resolve actions (fix → opens the edit dialog; reject → reason)
- The disputes count on the car page (admin/11 left it out until this table exists)
- Notification to the owner when resolved

**Out (later items):**
- The owner-side form (web/17)

## Steps
1. The `disputes` table comes from db/12.
2. Endpoints; resolving writes an audit entry.
3. Report builder shows "under review" for jobs with open disputes.
4. Queue and detail pages.

## Files and folders touched
- `packages/db/src/schema/disputes.ts`, `messages.dispute_id`, migrations 0027–0028, dev seed; `packages/shared` (`DISPUTE_STATUSES`, message kind `dispute_result`); `packages/i18n` and `packages/messaging` (`disputeResultMessage`); `workers/src/reports/build.ts`, `workers/src/messages/send.ts`; `apps/api/src/admin/disputes.{service,controller}.ts`, `cars.*` (disputes on the car); `apps/admin/src/lib/disputes.ts`, `apps/admin/src/pages/disputes/*`, `CarDetailPage.tsx`, nav badge; tests `apps/api/test/admin-disputes.test.ts`, `apps/admin/test/disputes.test.tsx`, `workers/test/{reports,messages}.test.ts`

## Done when
- [x] A dispute filed on the owner page appears in the queue
- [x] Fixing it changes the record, links the change to the dispute and notifies the owner
- [x] Reports mark disputed jobs while the dispute is open

### Decided while building (Dec 6, 2026)
- **The `disputes` table (db/12) was built here,** with a `dispute_status` enum, a check that resolved disputes have a note and a time, system-only row security and an `updated_at` trigger. `job_id` is null for a dispute about the car itself. The owner form (web/17) doesn't exist yet, so the tests and the dev seed (two open, one rejected) insert rows directly.
- **"Fixed" is linked to real changes:** it is refused (409) unless the job was corrected or rejected, or the car edited (`job.correct`, `job.reject`, `car.edit`), after the dispute was filed. The resolve audit entry (`dispute.fix`) lists those audit IDs in `correctionAuditIds`. The correction endpoints are unchanged: the dispute page opens the same edit dialogs as the car page. Rejecting is `dispute.reject` with the reason.
- **Who:** `disputes.manage` (admin, ops, support) for the queue, detail and resolve. The edit buttons still need `jobs.review` or `cars.edit`, so support can reject but needs ops to fix.
- **The owner is told** through the outbox: a `dispute_result` message (`messages.dispute_id`) with WhatsApp template `carfax_dispute_result` ("Update on the entry you reported for {car} ({plate}): {outcome} {note}") and an SMS fallback, in English and Urdu. The template has to be submitted to Meta with the others (setup/02). The note is capped at 300 characters.
- **Under review:** the report builder sets `underReview` on a job with an open dispute; the snapshot is taken when the order is built, so a report built while it's open keeps the mark.
- **Queue:** open disputes oldest first with "waiting N days", a menu badge with the open count, and fixed and rejected tabs (newest first). The car page shows open owner disputes and links to the first.

## Open questions
- Target response time to promise owners (e.g. 7 days)?
