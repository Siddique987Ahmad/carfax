# admin/18 — Dealer accounts and credits

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: admin/17

## Goal
The team can set up a dealer on a monthly plan, give them report credits and see how they use them, as described in the product doc's dealer plan.

## Decisions
- **Plans are set up by hand at first** (plan name, credits per month, price). There's no self-serve checkout until the plan has proven itself.
- **Credits are a ledger,** not a single number: each grant, use and expiry is a row, so the balance can always be explained.
- **The "verified history" badge** is switched on per dealer here; the web listing badge comes later.

## Scope
**In:**
- DB: `dealer_accounts` (as in the tech doc: user, business name, plan, monthly credits, status) and `dealer_credit_ledger` (account, change, reason, order_id, created_at)
- API: list, create and edit dealers; grant credits; the usage history endpoint
- UI: dealer list, dealer detail (balance, usage, invoices), "grant credits" dialog with a reason
- Monthly worker that adds plan credits

**Out (later items):**
- Dealer's own dashboard on the website (web/15)

## Steps
1. Dealer account and ledger tables come from db/12.
2. Endpoints, with every grant audited.
3. Monthly credit worker.
4. Admin pages.

## Files and folders touched
- `packages/db/src/schema/dealers.ts`, `packages/db/src/dealers.ts`, migrations 0024–0026, `packages/db/seed/dev.ts`; `apps/api/src/admin/dealers.{service,controller}.ts`; `workers/src/dealer-credits.ts`, `workers/src/jobs/dealer-credits.ts`, `workers/src/schedules.ts`; `apps/admin/src/lib/dealers.ts`, `apps/admin/src/pages/dealers/*`, nav; tests `apps/api/test/admin-dealers.test.ts`, `workers/test/dealer-credits.test.ts`, `apps/admin/test/dealers.test.tsx`

## Done when
- [x] A dealer can be created and given credits, and the balance equals the sum of the ledger
- [x] Monthly credits are added once per month, even if the worker runs twice
- [x] Every manual grant is in the audit log

### Decided while building (Dec 6, 2026)
- **The dealer half of db/12 was built here:** `dealer_accounts`, `dealer_credit_ledger`, the enums `dealer_status` (`active`, `paused`, `closed`) and `credit_reason`, and the `dealer_balances` view (`security_invoker`, so row security applies). Both tables are system-scope only. Claims and disputes stay in db/12 for admin/19 and web/16.
- **The ledger is enforced by the database:** the sign of `change` follows the reason (use and expire negative); `monthly` and `expire` rows carry a `YYYY-MM` period, unique per dealer; a `grant` needs a note; and the app user can't update or delete ledger rows, like the audit log.
- **No roll-over:** at the start of a month, whatever is left (plan credits and grants alike) expires as one `expire` row for the month before, then the plan's credits are added. `startDealerMonth` in `@carfax/db` does both under a lock on the account, so two runs at once add credits once.
- **The worker runs daily at 00:10 Pakistan time** (`dealer-credits`, scheduled queue), so a missed 1st catches up. Only active dealers; paused and closed ones get nothing.
- **A new dealer gets this month's credits at once,** and so does a dealer reactivated mid-month who hadn't had them. A change to the number of reports a month applies from the next month.
- **Creating a dealer** takes a phone (any spelling) and contact name; the user is created if needed and given the `dealer` role. One dealer account per phone (409).
- **Everything is `dealers.manage`** (super admins), including viewing. Grants are 1–1000 credits with a reason and are refused for a closed dealer. Audit actions: `dealer.create`, `dealer.update` (with before and after), `dealer.grant`.
- **Invoices** wait for payments (api/18); the detail page says so. A `use` row links to its report order; nothing writes `use` rows until dealer checkout (web/15).

## Open questions
- ~~Do unused credits roll over?~~ No: they expire at month end (decided Dec 6, 2026).
