# api/18 — Payments: JazzCash, Easypaisa and card

Status: done (Dec 6, 2026) · Phase: reports launch · Depends on: api/16, setup: business accounts

## Goal
Buyers pay for a report with JazzCash, Easypaisa or a card, and the report is delivered only after the payment is confirmed by the provider.

## Decisions
- **`POST /payments/:provider/init`** (tech doc) returns what the website needs to send the buyer to the provider's hosted checkout. We never handle card numbers ourselves.
- **`POST /payments/:provider/callback`** (tech doc) checks the provider's signature (HMAC hash for JazzCash and Easypaisa), then checks the amount and order match before marking anything paid.
- **Safe to receive twice:** `payments.provider_ref` is unique; a repeated callback changes nothing.
- **Missed callbacks:** a worker asks the provider for the status of payments still pending after 15 minutes, so a dropped callback doesn't leave a paid buyer without a report.
- **One `PaymentProvider` interface** with three implementations, so adding Safepay or PayFast later is one new file.
- **Paid → queue the report build;** failed or expired → order `cancelled`.
- **Reports stay free until the coverage gate** (api/16), so this code is built and tested in sandbox but no city charges until its switch is turned on.

## Scope
**In:**
- `PaymentProvider` interface; JazzCash, Easypaisa and card-gateway implementations (sandbox first)
- Init and callback endpoints, signature checks, amount checks
- Status-check job definition for the worker
- `GET /payments/:orderId/status` for the website to poll after returning from checkout

**Out (later items):**
- Refunds (admin/17, built: recorded manually with a reference; wire the provider refund API into `AdminOrdersService.refund` and add payments, callbacks and the provider filter to the orders endpoints), checkout page (web)

## Steps
1. Interface and the JazzCash implementation against its sandbox.
2. Easypaisa implementation.
3. Card gateway implementation (provider chosen in setup).
4. Callback handling in one transaction: payment row → order paid → queue build.
5. Status-check job for stuck payments.
6. Tests with recorded sandbox callbacks: bad signature refused, wrong amount refused, duplicate callback ignored.

## Files and folders touched
- `packages/payments/*` (new: provider interface, JazzCash, Easypaisa, card gateway, fake, config, `applyPaymentResult`), `apps/api/src/payments/*`, `workers/src/payment-status.ts` + `jobs/payment-status.ts`, `packages/db/src/schema/payments.ts` (migrations 0031, 0032), `packages/shared/src/constants/statuses.ts`, `packages/queue/src/index.ts`, `workers/src/schedules.ts`, API and worker config, `.env.example`; tests in `packages/payments/test`, `apps/api/test/payments.test.ts`, `workers/test/payment-status.test.ts`

## Done when
- [x] A sandbox payment with each provider ends with a delivered report
- [x] A callback with a bad signature or wrong amount changes nothing and is logged
- [x] A payment whose callback never arrived is completed by the status check

### Decided while building (Dec 6, 2026)
- **Not tried against the real sandboxes:** there are no merchant accounts yet (setup). JazzCash and Easypaisa follow their integration guides (field names, pp_SecureHash, merchantHashedReq, inquiry APIs) and are tested with callbacks we sign the same way, not recorded ones. Check both against the sandboxes, and record real callbacks for the tests, once the accounts exist. "Ends with a delivered report" is tested up to the order being paid and its build queued; the workers' build and PDF steps are already tested (workers/06, 07).
- **Providers live in a new package, `@carfax/payments`,** because the API (callbacks) and the workers (status check) both need them. `applyPaymentResult` is the one place a provider's answer is recorded, in one transaction.
- **A `payments` table** (one row per attempt): our `merchant_ref` (`CF` + 18 letters/digits, which both wallets accept) and the provider's `provider_ref`, both unique. Statuses `initiated`, `paid`, `failed`, `expired`; only `initiated` changes, so a repeated callback is ignored. A different attempt reusing a `provider_ref` is ignored too.
- **Easypaisa's return isn't signed,** so its callback is only trusted after asking Easypaisa's inquiry API. JazzCash's is checked by pp_SecureHash.
- **Card gateway** is still undecided: `card.ts` is the usual hosted-checkout shape (signed redirect, HMAC-signed webhook over `reference|transactionId|amount|status`, status API). Choosing a gateway means adapting that one file.
- **`PAYMENTS_PROVIDER=fake`** makes every provider a `FakeProvider`: checkout points at the website's `/dev/pay` page, which calls `POST /v1/payments/:provider/simulate` (refused outside fake). `sandbox`/`live` use the real providers; one without its settings returns 503 `SERVICE_UNAVAILABLE`. Production must be `live`.
- **A failed payment doesn't cancel the order** (unlike the plan): the buyer can try another provider. The worker job `payment-status` (every 5 minutes) asks providers about attempts still `initiated` after 15 minutes, expires them after 2 hours, and cancels paid-city orders with no payment in progress after 24 hours.
- **Callbacks:** JazzCash and Easypaisa send the buyer's browser back, so a good callback answers 303 to `PUBLIC_WEB_URL/reports/:orderId?payment=done|failed|pending`; the card webhook gets JSON. A bad signature or a wrong amount is 400, changes nothing, and logs `payment callback refused` with the reason.
- **Money for an order that was cancelled meanwhile** is still recorded as paid, and an error is logged for ops to deliver or refund it.
- `GET /v1/payments/:orderId/status` returns the order status, `paid`, and every attempt.
- Not done here: automatic refunds when a PDF fails for good (workers/07 note) and the provider refund APIs. Both need the merchant accounts; refunds stay manual in admin/17 for now.

## Open questions
- Which card gateway? Decide with the merchant accounts in setup.
- Do JazzCash and Easypaisa support refunds by API? Needed for admin/17.

## From workers/07 (Dec 5, 2026)
- When a report PDF fails for good, the order gets `pdf_error` and an audit log entry `report.pdf_failed`. Refund paid orders in that case (automatically, as the tech doc's buying flow says), then set `refunded_at` and the status.

## From api/16 (Dec 6, 2026)
- A paid order is `pending` with `price_pkr > 0` and `needsPayment: true`; nothing is queued for it. On payment set `status = 'paid'` and call `QueueService.enqueueReport('build', orderId, { jobId: orderId })`.
- Prices are in `REPORT_PRICING` (`packages/shared/src/report-pricing.ts`); flip a city's `paid` to start charging.
