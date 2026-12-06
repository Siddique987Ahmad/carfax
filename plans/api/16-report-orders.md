# api/16 — Report orders and the free-until-coverage switch

Status: done (Dec 6, 2026) · Phase: pilot (free reports) · Depends on: api/15

## Goal
A signed-in buyer can order a report for a car. Reports are free in a city until it meets the coverage gate, and become paid there with a config change, not new code.

## Decisions
- **`POST /reports/orders`** (tech doc) with `{ carId }` from the search result.
- **Buyers must sign in with phone OTP** (web audience, api/03) before ordering. The phone is where the report link is sent, and it lets us limit free reports.
- **Price per city from one config** (`report-pricing.ts` in `packages/shared`): `{ lahore: { paid: false, pricePkr: 0 } }`. The city is taken from the car's most recent approved job. **Every city starts free** (product doc Gate 3: sell only when searches find a history).
- **Free orders skip payment:** status goes straight to `paid` (amount 0) and the report build is queued.
- **Paid orders wait for payment** (api/18); dealers can pay with credits (api/19).
- **A report is a snapshot:** built from the data at order time and stored, so the buyer's copy doesn't change later.
- **Free orders are limited** to 5 per account per day (api/14), to stop free scraping.

## Scope
**In:**
- `POST /reports/orders`, `GET /reports/orders` (the buyer's own orders)
- Pricing config and the city lookup
- Queue the report build (workers: report build and PDF) for free or paid orders

**Out (later items):**
- Payment (api/18), report content and delivery (api/17)

## Steps
1. Pricing config with tests.
2. Order service: price lookup, create order, branch on free/paid.
3. Queue the build job for free orders.
4. Tests: a free city order is paid at 0 and queued; switching the city to paid makes the next order wait for payment.

## Files and folders touched
- `apps/api/src/reports/*` (orders service, controller, module), `packages/shared/src/report-pricing.ts` (+ test), `apps/api/src/queue/queue.module.ts` (`enqueueReport` job id option), `apps/api/test/report-orders.test.ts`

## Done when
- [x] Ordering in a free city produces a report without any payment step
- [x] Changing one config value makes that city's new orders require payment
- [x] A 6th free order in a day is refused

### Decided while building (Dec 6, 2026)
- **A free order stays `pending` at 0 rupees** (not `paid`), as workers/06 expects: the builder treats `pending` + 0 as ready. `needsPayment` in the response is `pending` with a price above 0.
- **Routes:** `POST /v1/reports/orders` `{ carId, locale? }` (201) and `GET /v1/reports/orders` (the buyer's last 50). Only `web` sign-ins may order (403 otherwise).
- **Pricing:** `REPORT_PRICING` is keyed by the `CITIES` names; `reportPrice(city)` returns 0 while a city is free. The city is the garage city of the car's latest reportable job (approved, not excluded, across merged cars). A car with no such job, or an unknown city, is free.
- **The free limit is counted in the service, not with `@RateLimit`**, so only free orders count; paid orders are limited by payment. 6th free order in 24 h: 429 `RATE_LIMITED` with `retryAfterSeconds`.
- **Queued with job id = order id**, so a double submit queues one build. If Redis is down the order is still made; the report sweep builds it.
- `buyer_phone` is the signed-in user's phone; `locale` comes from the request (default `en`).

## Open questions
- Should pricing move into the database with an admin screen once more than one city is live? Proposed: yes, at that point.

## From workers/06 (Dec 5, 2026)
- The `report_orders` table exists (migration 0017). A free order is `pending` with `price_pkr = 0`; queue `reports` / `build { orderId }` (job id = order id) after creating it. The workers' `report-sweep` builds any ready order within about a minute anyway.
- Never rebuild an order's snapshot: a corrected report is a new order.

## From workers/07 (Dec 5, 2026)
- Set `report_orders.locale` (`en` | `ur`) from the site's language: the PDF and the "report ready" message use it. A `buyer_phone` means the buyer gets the link on WhatsApp (or SMS) once the PDF is made.

## From api/14 (Dec 6, 2026)
- Put `@RateLimit('freeReports')` on the free-report order route: 5 per account per day (`apps/api/src/common/throttle/limits.ts`).
