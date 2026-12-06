# web/09 — Report page

Status: built (Dec 6, 2026); the web/12 phone budget isn't measured yet · Phase: pilot · Depends on: web/08, workers/06, api/17

## Goal
The buyer sees the car's full recorded history in a page that's quick to read on a phone, with the warnings that matter at the top.

## Decisions
- **Bill pages too (from api/12):** render `GET /v1/bills/:token` at `/b/:token` with the same layout and the `bill.notice` text; no login, no phone numbers.
- **Warnings first:** a possible mileage rollback (a reading lower than an earlier one) and body-work records (denting, painting, panel replacement) are shown at the top, before the full list. The product doc says drops are flagged, never hidden.
- **The report is a frozen copy.** It's built once per order (workers/06) and stored, so the page, the PDF and the verification QR code (web/10) always match.
- **The mileage chart is plain SVG drawn on the server.** No chart library, so the page stays light on low-end phones (web/12).
- **What it shows, per the product doc's data table:**
  - Make, model and year
  - The last 4 characters of the chassis number
  - Each job's date and city
  - Each odometer reading (not the photo)
  - The work done
  - "Verified partner workshop," with the workshop name only if that garage opted in
- **Jobs with an open dispute are shown marked "under review"** (admin/19).
- **The coverage disclaimer (web/04) appears at the top and the bottom.**
- **The page is private:** only the buyer who ordered it (or anyone they share the link with, using an unguessable ID) can see it, and it's marked `noindex`.

## Scope
**In:**
- `/reports/[orderId]`: summary box (records, years covered, latest mileage, warnings), mileage chart, a timeline of services and repairs, body-work section, disclaimer, generated date
- Share button (copy link, WhatsApp)
- Free reports in the pilot: the order is created with price 0, then a one-question survey: "Would you have paid Rs X for this?" (the product doc's demand test)

**Out (later items):**
- PDF and QR code (web/10), payment (web/13)

## Steps
1. Agree the frozen report data shape with workers/06.
2. Build the summary box and warning banners.
3. Build the SVG mileage chart with drops highlighted.
4. Build the timeline and body-work section.
5. Add sharing and the pilot survey.

## Files and folders touched
- `apps/web/src/app/[locale]/reports/[orderId]/page.tsx`, `s/[token]/page.tsx` (shared link), `b/[token]/page.tsx` (bill), `check/[number]/report/page.tsx` (order button)
- `apps/web/src/components/report/*` (`ReportView`, `OrderButton`, `ShareBox`, `SurveyBox`, `texts.ts`)
- `packages/report-template`: `MileageChart.tsx` (new), body-work box, `verification` optional; `report-css.ts` regenerated
- `packages/shared/src/report-survey.ts`; `packages/db` `report_surveys` (migration 0036)
- `apps/api`: `POST /v1/reports/orders` takes `number`; `GET`/`POST /v1/reports/:orderId/survey`; admin stats `survey`; buyer order DTOs renamed `BuyerOrderDto`/`BuyerOrdersDto`
- `apps/admin/src/pages/HomePage.tsx` (survey table)
- Tests: `apps/web/test/report.test.tsx`, `apps/api/test/report-survey.test.ts`, `packages/report-template/test/report-template.test.ts`, `apps/admin/test/dashboard.test.tsx`

## Done when
- [x] A seeded car with a mileage drop shows the rollback warning at the top (checked live: dev car LEV2050, 2 warnings, then the chart with the drops in red)
- [x] No customer name, phone or photo appears anywhere in the page source (the snapshot schema has none; the page test checks for phone numbers and `<img>`)
- [ ] The page passes the web/12 budget on a throttled low-end phone profile: not measured (no Lighthouse here). The page now ships the report template and the i18n dictionaries to the browser; web/12 should measure it
- [x] Survey answers are stored and counted on the admin dashboard (`report_surveys`; dashboard table by price asked)

## Decided while building (Dec 6, 2026)
- **The report loads in the browser, not on the server.** The website's server can't see the buyer's session (web/08), and shared links are limited per IP by the API (api/17), so they must come from the viewer's browser. The page polls every 3 seconds while `status` is `building` (up to 3 minutes, then a retry button).
- **Ordering:** "Get the full report, free" on `/check/<number>/report` (after sign-in) posts `{ number, locale }`. The API now accepts `number` (a plate or chassis number, any spelling, matched like the search) instead of `carId`, so car ids never reach the website. If a city has turned paid, the button says payment opens soon (web/13).
- **Warnings first:** the template now has, in order, the summary, the rollback warnings, a body-work box (dates, work and city of each denting or painting job), the mileage chart and the records. The PDF gets the same, since it's one template.
- **Chart:** plain SVG (`MileageChart`). The scale runs from just under the lowest reading to the highest, so a drop is visible, and drops are red dots. Left to right in both languages.
- **QR and verification code are left out on the page** (`verification` is optional in `ReportDocument`). The code exists only once the PDF is made; web/10 shows it with the PDF download.
- **Share:** "Share link" uses the phone's share sheet, or copies the link; "Send on WhatsApp" opens `wa.me` with the link. The link is built on the site's own address, in the sharer's language (`/ur/s/<token>`), since the API's `PUBLIC_WEB_URL` may differ on previews. The shared page sends no referrer, so the token doesn't leak.
- **Survey:** each order gets one of Rs 500 / 1,000 / 1,500 (`SURVEY_PRICES_PKR`, picked from the order id), answers yes / maybe / no, once (409 after). Not asked for paid or dealer-credit orders. The admin dashboard shows answers and the yes share per price.
- **Bill page `/b/<token>`:** rendered on the server (the bill endpoint has no per-IP limit), no sign-in, no phone numbers, with `bill.notice` in the page's language (the API sends it in English only).
- **Not built:** a refresh of the report when new records arrive (open question below); a mobile-first layout for the records table (it's the PDF's table; it scrolls sideways if needed on very narrow screens).
- **Found and fixed:** the API had two `OrderDto` classes (buyer orders and admin orders), so the generated client gave the buyer's order the admin type. The buyer's are now `BuyerOrderDto`/`BuyerOrdersDto`.

## Open questions
- If new records arrive after purchase, can the buyer refresh the report for free (e.g. within 30 days)?

## From workers/07 (Dec 5, 2026)
- Render `<ReportDocument snapshot locale verification>` from `@carfax/report-template` with the order's `report_snapshot`, so the page and the PDF are the same. Its CSS is `REPORT_CSS` (generated), or the site's own Tailwind build, which sees the same classes.

## From api/17 (Dec 6, 2026)
- `GET /v1/reports/:orderId` returns `{ status, pdf: { status, url }, report, verifyCode, limits }`. Poll while `status` is `building`; `report` follows `ReportSnapshotSchema` and `SAMPLE_REPORT_SNAPSHOT` (`@carfax/shared`) is a fixture for building the page. Show `limits` on the page.
- Shared links are `PUBLIC_WEB_URL/s/<token>`; the page loads `GET /v1/public/reports/:token` (404 when expired).

## From web/03 (Dec 6, 2026)
- Render the report with `ReportDocument` from `@carfax/report-template/document` (not the package root, which imports `react-dom/server`), as the sample report page does (`apps/web/src/app/[locale]/sample-report/page.tsx`).

## From web/04 (Dec 6, 2026)
- Put `<CoverageDisclaimer locale={locale} />` on the report page, as on the sample report.

## From web/08 (Dec 6, 2026)
- Private data renders in the browser after sign-in (`SignedInGate`, `useSession().api`): the website's server can't see the session (see web/08). The shared-link page (`/s/<token>`, public) can still render on the server.
