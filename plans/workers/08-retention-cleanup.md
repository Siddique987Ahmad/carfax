# workers/08 — Data retention and clean-up

Status: in progress (code done Dec 5, 2026; dry run on staging for a week, then `CLEANUP_ENABLED=true`) · Phase: pilot · Depends on: workers/01

## Goal
Data that's no longer needed is removed on a schedule, keeping storage costs down and holding less personal data. This matters for the data protection advice the product doc says is still to be sought.

## Decisions
- **Nightly clean-up job,** registered in the scheduler (workers/01):

| Data | Rule |
|---|---|
| Photos uploaded but never attached to a synced job | Delete after 7 days |
| Expired OTP codes and used refresh tokens | Delete after 1 day |
| Abandoned report orders (unpaid) | Delete after 30 days |
| Message log phone/content details | Keep status and cost only after 90 days |
| Finished BullMQ jobs | Handled by queue settings (workers/01) |

- **Never deleted:** approved jobs, their odometer photos, audit logs (admin/20) and paid orders. These are the product's evidence.
- **Retention periods are kept in one config file,** to be updated after legal advice.
- **Each run logs what it deleted,** as counts only.

### Decided while building (Dec 5, 2026)
- **Two rows of the table need no job:** login codes live in Redis with a 5-minute expiry (api/03), so there's no table to clean; and the message log never stored phone numbers or message text (workers/04), only status and cost.
- **Retention periods** are `RETENTION_DAYS` in `packages/shared/src/constants/retention.ts` (orphan photo 7, dead refresh token 1, unpaid order 30).
- **Orphan photos** are objects under `jobs/` in the photo bucket, older than 7 days, that no `job_photos` row names as its original, thumbnail or display version. The app uploads before the job syncs (api/07), so these are jobs deleted on the phone or lost with it. Found by listing the bucket a page at a time and checking each page against the database; deleted 1,000 per request.
- **Refresh tokens** revoked (rotated, signed out) or expired more than a day ago. A revoked token presented again after that is simply unknown (401), rather than also revoking its family; reuse detection still works for a day.
- **Unpaid orders:** priced orders still `pending` or `cancelled`, never built, created more than 30 days ago. Free orders, paid ones and anything with a report are never deleted. When db/11 adds `payments`, decide whether failed payment rows go with their order.
- **Dry run by default:** `CLEANUP_ENABLED` (default `false`) must be `true` to delete; until then the nightly run logs what it would delete. Scheduled `cleanup` at 02:30 on the `scheduled` queue. Each rule runs on its own; one failing (e.g. storage down) is reported with count -1, the others still run, and the job then fails so the queue retries. Logs counts only.

## Scope
**In:**
- The clean-up job and rules above
- A dry-run mode that only reports counts
- Customer deletion when a garage leaves: kept as an open question until the legal advice

**Out (later items):**
- Nightly trust score (admin/15), daily metrics (admin/16), monthly dealer credits (admin/18). Those are scheduled jobs owned by the admin plans.

## Steps
1. Write each rule as its own function with tests.
2. Add the nightly job and dry-run mode.
3. Run it in dry-run on staging for a week, then turn it on.

## Files and folders touched
- `workers/src/cleanup/*`, `packages/shared/src/constants/retention.ts`

## Done when
- [ ] A dry run on staging reports sensible counts
- [x] Orphan photos older than 7 days are gone from storage (`workers/test/cleanup.test.ts`, against SeaweedFS)
- [x] Nothing in the "never deleted" list is touched (tested)

## Open questions
- When a garage leaves, should its private customer list be deleted? Wait for the legal advice on Pakistan's data protection rules.

## From api/15 (Dec 6, 2026)
- New rule `searchIpHashes`: clears `searches.ip_hash` after 30 days (`RETENTION_DAYS.searchIpHash`); the rows stay for the hit-rate metric. It follows the same dry-run switch as the other rules.
