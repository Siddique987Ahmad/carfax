# api/20 — Owner claim and disputes

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: api/03, api/17, admin/19

## Goal
A car owner can see their own car's record for free and report a wrong entry, as the product doc promises, without this becoming a way for anyone to get free reports.

## Decisions
- **`POST /owner/claim`** (tech doc). Knowing the plate isn't enough proof, because anyone can read a plate. A claim succeeds only if one of these is true:
  - the owner's verified phone matches the customer phone on at least one job for that car (checked inside the API; the phone is never shown), or
  - the owner enters the **full chassis number** from the registration book and it matches.
- **A claimed car shows its record** in the same shape as a report, for free, to that owner only.
- **A car can have more than one claim** over time (cars get sold); a new owner's claim doesn't remove the old one, but the old owner only sees records up to the new claim date.
- **`POST /disputes`** (tech doc) lets a claimed owner report a wrong job with a message; ops handles it in admin/19.

## Scope
**In:**
- `POST /owner/claim`, `GET /owner/cars`, `GET /owner/cars/:id` (the record)
- `POST /disputes`, `GET /disputes` (the owner's own disputes and their status)
- DB: `car_claims` (car, user, method, claimed_at) — add to db: reports tables

**Out (later items):**
- Reviewing disputes (admin/19), owner pages (web)

## Steps
1. Claim service with the two proof methods.
2. Owner record endpoint reusing the report schema (api/17).
3. Dispute create/list.
4. Tests: plate-only claim refused; phone-match claim works; wrong chassis refused; a claimed owner can't see another car.

## Files and folders touched
- `apps/api/src/owner/*` (claims, record and disputes), `packages/db/src/schema/disputes.ts` (`car_claims`, migration 0034), `packages/db/src/report-snapshot.ts` (the report builder, moved from `workers/src/reports/build.ts`), `packages/shared/src/constants/statuses.ts` (`CLAIM_METHODS`), `apps/api/src/common/throttle/limits.ts`, `apps/api/test/owner.test.ts`

## Done when
- [x] An owner whose phone is on a job can claim the car and see its record
- [x] Someone with only the plate number can't claim it
- [x] A dispute appears in the admin disputes queue

### Decided while building (Dec 6, 2026)
- **`POST /v1/owner/claim` `{ plate?, chassisNo? }`** (200). The plate or chassis finds the car (current plate; merged cars resolve to the one kept). Proof: the signed-in phone equals the customer phone on any non-rejected job of the car, or `chassisNo` equals the car's chassis. Everything else, including unknown cars, is the same 403 `details.reason: 'not_verified'`, so claims can't probe what we know. Website sign-ins only; 10 tries an hour (`ownerClaim`). Claiming again returns `alreadyClaimed: true`.
- **`car_claims`** (`car_id`, `user_id`, `method` phone|chassis, `claimed_at`), unique per car and person, system-only RLS.
- **The record is built live** with the report builder, which moved to `@carfax/db` (`buildReportSnapshot`, re-exported by the workers) and gained an `until` date. A previous owner sees records up to the Pakistan date of the next owner's claim (`recordsUntil`). Not stored: it's free and always current.
- **`POST /v1/disputes` `{ carId, jobId?, message }`** only for a claimed car, and `jobId` must be a record that owner can see. One open dispute per job per owner (409). 10 a day (`disputes`). `GET /v1/disputes` lists the owner's own with status and resolution note.
- **`GET /v1/owner/cars`** lists claims with car, plate, method and `recordsUntil`; `GET /v1/owner/cars/:carId` is `{ recordsUntil, report }`, 404 for unclaimed cars.
- Open question kept: owners who pass neither check contact support (by hand).

## Open questions
- What should an owner do if they can't pass either check (e.g. new car at a garage that didn't save their phone)? Proposed: "contact support," handled by hand.
