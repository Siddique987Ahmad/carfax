# api/19 — Dealer credits

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: api/16, admin/18

## Goal
A dealer on a monthly plan orders reports using credits instead of paying each time, and can see their balance and history.

## Decisions
- **`GET /dealer/credits`** (tech doc) returns the balance and recent ledger rows from `dealer_credit_ledger` (set up by admin/18).
- **Ordering with credits:** `POST /reports/orders` with `payWith: 'credits'`. The API locks the dealer account row, checks the balance, writes a `-1` ledger row and marks the order paid, all in one transaction, so two orders at once can't spend the same credit.
- **Credits work in every city,** paid or free, so dealers get used to the flow before reports are charged.
- **A failed report build refunds the credit** automatically (`+1` row with the reason).

## Scope
**In:**
- `GET /dealer/credits`
- Credit payment path in the order service
- Credit refund when the build fails

**Out (later items):**
- Granting credits and plans (admin/18), dealer dashboard (web)

## Steps
1. Balance query (sum of ledger rows).
2. Credit payment inside the order transaction with `SELECT … FOR UPDATE`.
3. Refund on build failure (called from the worker's failure handler).
4. Tests: 10 parallel orders with 5 credits → exactly 5 succeed.

## Files and folders touched
- `apps/api/src/dealer/*` (new), `apps/api/src/reports/orders.{service,controller}.ts`, `packages/db/src/dealers.ts` (`spendDealerCredit`, `refundDealerCredit`), `packages/db/src/schema/dealers.ts` (migration 0033), `workers/src/reports/{deliver,build}.ts`; tests `apps/api/test/dealer-credits.test.ts`, `workers/test/dealer-credit-refund.test.ts`

## Done when
- [x] A dealer with credits gets a report without payment, and the balance drops by one
- [x] Parallel orders never spend more credits than the dealer has
- [x] A failed build gives the credit back

### Decided while building (Dec 6, 2026)
- **`POST /v1/reports/orders` takes `payWith: 'price' | 'credits'`** (default `price`). A credit order is created `paid` at 0 rupees (the money came with the plan) and its build is queued at once. It isn't counted against the 5 free reports a day.
- **One transaction:** the order is inserted, then `spendDealerCredit` locks the dealer's account row (`FOR UPDATE`), checks the balance and writes the `-1` `use` row. If there's no credit the transaction rolls back, so a refused order leaves nothing behind. Refusals: 409 `CONFLICT` with `details.reason: 'no_credits'`; 403 with `no_dealer` or `not_active` (paused or closed plans can't spend).
- **One credit per order, one refund per order:** two partial unique indexes on the ledger (migration 0033).
- **Refunds** (`refundDealerCredit`, `+1` `refund` row with the reason): when the PDF fails for good (`recordPdfFailure`; the audit entry gets `dealerCreditRefunded: true`) and when the build finds no car (the order is then `cancelled`). The report build itself doesn't otherwise fail for good; the snapshot stays viewable online after a PDF failure.
- **`GET /v1/dealer/credits`:** plan, status, balance and the last 50 ledger rows; 404 for non-dealers. A grant's note is the team's internal reason, so it's hidden; refund notes are shown.

## Open questions
- None

## From api/16 (Dec 6, 2026)
- Dealer orders go through `ReportOrdersService` (`apps/api/src/reports/orders.service.ts`); paying with a credit should set the order `paid` and queue the build the same way api/18 does.

## From api/17 (Dec 6, 2026)
- Dealers share reports with buyers through `POST /v1/reports/:orderId/share` (30 days).

## From api/18 (Dec 6, 2026)
- Paying with a credit should go through the same steps as a payment: set the order `paid` and queue `reports`/`build` with job id = order id (see `applyPaymentResult` in `@carfax/payments`).
