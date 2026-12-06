# admin/13 — Merge duplicate cars

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/12

## Goal
When the same car exists twice (typed plate vs scanned plate, plate vs chassis, two garages adding it offline), ops can combine them into one record, so its history isn't split.

## Decisions
- **Duplicate suggestions (from api/06):** read open rows from `car_duplicate_candidates` (plate and chassis pointing at different cars) alongside the computed suggestions, and set `resolved_at`/`resolved_by` when ops merge or dismiss a pair. `CarIdentityService` already follows `merged_into_id`.
- **Merges also move plate history (db/04b):** the merged car's registrations move to the kept car, ending any duplicate current plate with reason `correction`.
- **Preview before merge:** both cars side by side, with the combined mileage timeline.
- **No deletes.** The merged-away car keeps a `merged_into_id` pointer, so old links and report orders still resolve to the right car.
- **Merging can be undone** within 30 days, because the jobs that moved are stored in the audit entry.
- **Suggest likely duplicates:** same chassis, or plates that differ by one character, with the same make and model.

## Scope
**In:**
- DB: `cars.merged_into_id` (nullable, self-reference)
- API: `GET /admin/cars/duplicates` (suggestions), `POST /admin/cars/merge` (as in the tech doc: keep id, merge id, note), `POST /admin/cars/merge/:auditId/undo`
- Merge moves jobs, report orders, disputes and reminders to the kept car in one transaction, then runs the flag checks again (`QueueService.enqueueCarCheck(keptCarId)` after commit, from workers/02)
- UI: "Merge with…" on the car page, a suggestions list, the preview, and confirm
- When an admin/12 edit is refused with `MERGE_INSTEAD`, the dialog links to the other car; start the merge from there

**Out (later items):**
- None

## Steps
1. `merged_into_id` comes from db/04; car lookups follow the pointer.
2. Merge service: move rows, set the pointer and write the audit entry, all in one transaction.
3. Undo service using the audit entry.
4. Duplicate suggestion query.
5. UI: suggestions, preview, confirm.

## Files and folders touched
- `packages/db/migrations/0021_car_merge.sql`, `apps/api/src/cars/car-merge.service.ts`, `apps/api/src/admin/{merges.controller,cars.service,cars.controller}.ts`, `apps/api/test/admin-merges.test.ts`, `apps/admin/src/lib/merges.ts`, `apps/admin/src/pages/cars/{MergePage,DuplicatesPage,CarHistory,CarDetailPage,CarsPage,EditCarDialog}.tsx`, `apps/admin/test/merges.test.tsx`

## Done when
- [x] After a merge, searching either plate opens the kept car with all jobs
- [x] An old report order for the merged car still opens
- [x] Undo restores both cars exactly

### Decided while building (Dec 5, 2026)
- **Migration 0021:** a merged-away car gives its plates and chassis number to the car it is merged into, so the "every car needs a chassis number or a plate" rule (migration 0005) now skips merged cars. The rule is checked again when `merged_into_id` changes, so an undo must give the car its identifier back. The migration also adds `fuzzystrmatch` for the one-character plate suggestions.
- **What moves:** jobs, reminders, report orders and plates. If both cars have a current plate, the kept car's plate stays current and the other is ended as a `correction`. The chassis number moves if the kept car has none, and the kept car's empty make, model and year are filled from the other car. Car aliases (api/06) aren't moved: lookups already follow `merged_into_id`.
- **Refused:**
  - Two different chassis numbers: these are different cars, so fix the wrong chassis number first (admin/12).
  - A car that was already merged.
  - Merging a car with itself.
- **Undo:**
  - **Where the data is:** the `car.merge` audit entry stores every row id that moved, plus each plate's state before the merge. Undo puts back exactly those rows, and the test compares both cars field by field before and after.
  - **When it's allowed:** within 30 days, and only once (a `car.merge_undo` entry). Any fields filled on the kept car are only cleared if they haven't changed since.
  - **Plate clash:** if a plate of the merged car has since gone to another car, undo is refused (409) and must be done by hand.
  - **Locking:** the app can't lock audit rows (it may not update them), so both cars are locked in id order instead.
  - **Mileage checks:** after a merge, the kept car's checks run again; after an undo, both cars' checks do.
- **Suggestions:**
  - `GET /v1/admin/cars/duplicates` lists open api/06 pairs, plus current plates one character apart (levenshtein 1) on cars with the same make and model, ignoring case. Merged cars are left out.
  - "Not the same car" (`POST …/duplicates/dismiss`, audited) resolves the pair, or stores it as `dismissed` if it was a computed suggestion, so it isn't suggested again.
  - A merge resolves the pair's open candidate rows.
- **Old report orders:** they move with their car, and a report built from the merged car's id follows the pointer (`reportCarIds`). There is no report-order page yet (web plans), so the test checks the order's car and `countReportRecords(mergedId)`.
- **UI:**
  - **Merge page** (`/cars/merge?keep=&merge=`): both cars side by side with a Swap button, the combined mileage chart (the second car's visits in red) with a warning for any drop the merge would create, and a required note.
  - **Starting a merge:** "Merge with…" on a car's page opens the merge page with a search for the other car. "Possible duplicates" on the Cars page lists suggestions, keeping the car with more jobs by default.
  - **Undo:** an "Undo merge" button appears on the merge entry in the kept car's history while it can still be undone.
  - **From admin/12:** a `MERGE_INSTEAD` refusal links straight to the merge page.

## Open questions
- ~~This same logic serves the sync conflict in api/06 (two offline-created copies of one car). Build it once in a shared service.~~ Built once as `CarMergeService` in `apps/api/src/cars`, exported by `CarsModule` next to `CarIdentityService`. Sync (api/06) still answers two offline copies with an alias, which needs no merge; it can call the service if that changes.
