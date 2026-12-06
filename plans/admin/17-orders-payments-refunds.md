# admin/17 — Report orders, payments and refunds

Status: done (Dec 5, 2026) · Phase: reports launch · Depends on: api/18

## Goal
The team can answer "I paid but didn't get my report" in under a minute, and issue a refund when it's owed.

## Decisions
- **Search orders by order ID, buyer phone, plate or provider reference,** since that's what customers will quote.
- **Refunds are super admin only,** with a reason. They go through the provider's refund API where one exists; otherwise the refund is marked "refunded manually" with the reference.
- **"Resend report"** regenerates the PDF if needed and sends the link again, which fixes most complaints without a refund.

## Scope
**In:**
- API: `GET /admin/orders?q=&status=&provider=&from=&to=`, `GET /admin/orders/:id` (order, payment attempts, provider callbacks), `POST /admin/orders/:id/resend`, `POST /admin/orders/:id/refund`
- UI: orders list with status filters, order detail with a payment timeline, and resend and refund actions
- Revenue tiles added to the dashboard (admin/16)

**Out (later items):**
- Dealer credits (admin/18)

## Steps
1. List and detail endpoints, joining payments and callback records.
2. Resend action (queues the PDF job, then WhatsApp/SMS).
3. Refund action per provider; manual fallback.
4. Orders pages; revenue on the dashboard.

## Files and folders touched
- `apps/api/src/admin/orders.{service,controller}.ts`, `apps/api/src/admin/stats.*` (revenue), `apps/api/src/queue/queue.module.ts` (`enqueueReport`), `apps/admin/src/lib/orders.ts`, `apps/admin/src/pages/orders/*`, `apps/admin/src/pages/HomePage.tsx`; tests `apps/api/test/admin-orders.test.ts`, `apps/admin/test/orders.test.tsx`

## Done when
- [x] An order can be found by any of the four search keys
- [x] Resend delivers a working link
- [x] A refund changes the order to `refunded` and is audited

### Decided while building (Dec 5, 2026)
- **Built before payments (api/18).** There is no payments or callbacks table yet, so the detail returns `paymentsLive: false` with empty `payments` and `callbacks`, and the UI says payments aren't live. The `provider` filter and provider-reference search are left out until api/18 adds the columns; adding them there is one more `or` in the search.
- **Search:** a whole order ID, its first 8 characters (shown in the list), the buyer's phone in any spelling (`normalisePakistanMobile`), or a plate the car has or had (exact, normalised). Plus a status filter and `from`/`to` Pakistan dates; newest first, 25 a page.
- **Resend picks up where the order stopped** (`POST /admin/orders/:id/resend`, `orders.view`, so support can do it): not built → queue `reports/build`; built without a PDF → clear `pdf_error` and queue `pdfs/render-report`; delivered → a new `report` message to the buyer's phone. Each is a fresh queue id; the sweepers cover a Redis outage. Refused (409) for refunded or cancelled orders, or when there's no phone. Audited as `report.resend`.
- **Refunds are manual for now** (`POST /admin/orders/:id/refund`, `orders.refund` = super admin): the refund is made in the provider's portal, then recorded with its reference and a reason. Only paid or delivered orders with a price; a free report is refused (409). Audited as `report.refund` with `method: 'manual'`. The provider refund API comes with api/18 if JazzCash/Easypaisa offer one.
- **Stage** in support's words (building, making PDF, PDF failed, delivered, refunded, cancelled), and a timeline built from the order's times, its messages and its audit entries.
- **Revenue tiles** on the dashboard come live from `report_orders` (not the nightly snapshots) for the chosen range, whole country (orders have no city): orders, paid orders, revenue (paid + delivered) and refunds. The city filter doesn't apply to them.

## Open questions
- Do JazzCash and Easypaisa merchant accounts support refunds by API? Check during setup/02.

## From api/18 (Dec 6, 2026)
- Payments are in the `payments` table (one row per attempt, `provider`, `status`, `merchant_ref`, `provider_ref`, `failure_reason`, `provider_response`). Add them to the order detail and a provider filter to the list. A payment for an already-cancelled order logs `payment arrived for a closed order`: ops delivers or refunds it.
