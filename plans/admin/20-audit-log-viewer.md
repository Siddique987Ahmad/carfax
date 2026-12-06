# admin/20 — Audit log viewer

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: admin/06

## Goal
A super admin can see who changed what and when, with the value before and after. This matters for disputes, fraud checks and any legal question about the data.

## Decisions
- **Super admin only,** as in the tech doc (`GET /admin/audit`).
- **Read-only.** There is no edit or delete, in the UI or the API. The database user the API runs as can't update or delete `audit_logs` rows.
- **Show before/after as a field-by-field difference,** not raw JSON.

## Scope
**In:**
- API: `GET /admin/audit?actor=&entity=&entity_id=&action=&from=&to=&page=`
- DB: revoke UPDATE and DELETE on `audit_logs` from the API's database role
- UI: filterable list; detail with the changed fields highlighted; links to the changed garage, car, job or order
- "History" links from the garage, car and job pages open the log filtered to that record

**Out (later items):**
- Exporting the log (add if a legal request needs it)

## Steps
1. Endpoint with filters and an index on (entity, entity_id, created_at).
2. The database permission change comes from db/06.
3. List and diff view.
4. History links from the other detail pages.

## Files and folders touched
- `packages/db/src/append-only.test.ts` (no migration needed); `apps/api/src/admin/audit.{service,controller}.ts`; `apps/admin/src/lib/audit.ts`, `apps/admin/src/pages/audit/AuditPage.tsx`, `apps/admin/src/components/HistoryLink.tsx`, the garage, car and job pages, `router.tsx`; tests `apps/api/test/admin-audit.test.ts`, `apps/admin/test/audit.test.tsx`, `shell.test.tsx`, `cars.test.tsx`

## Done when
- [x] Every action from admin/05–19 appears with the right person and before/after values
- [x] An attempt to update or delete an audit row in SQL as the API role fails
- [x] Non-super-admins get 403

### Decided while building (Dec 6, 2026)
- **No migration needed:** 0008 already revokes UPDATE, DELETE and TRUNCATE on `audit_logs` from `carfax_app`, and the `(entity, entity_id, created_at)` index came with db/06. A new database test runs as `carfax_app` and checks that updating, deleting and truncating audit rows are refused (and the same for the dealer credit ledger, admin/18).
- **API:** `GET /admin/audit?actor=&entity=&entity_id=&action=&from=&to=&page=&pageSize=` (newest first, 50 a page). `actor=system` finds the workers' entries. `action` is exact, or a whole area when it ends in a dot (`car.`). Dates are Pakistan days. Filter values are checked against a strict pattern, so nothing odd reaches SQL. `GET /admin/audit/filters` lists the actions, record kinds and people that appear in the log. Both are `audit.view` (super admins).
- **Diff:** every field of `before` or `after` is listed, changed ones highlighted (old value struck through, new in green), so an add or a removal shows too. The record links to its page for garages, cars, jobs, orders, dealers and disputes.
- **History links** appear on the garage, car and job pages for super admins only, opening `/audit?entity=…&entityId=…`. Filters live in the URL.
- **"Every action appears":** the API test runs actions from several admin screens (garage approval, car correction, dealer creation and grant) and checks the person, note and before/after values; every service writes its audit row in the same transaction as the change.
- With this, every section in the menu is built; the shell test now checks that no menu item falls back to the placeholder.

## Open questions
- ~~How long to keep the log?~~ Forever for now (it's small); the cleanup worker (workers/08) doesn't touch it.
