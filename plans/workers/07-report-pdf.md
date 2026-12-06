# workers/07 — Report PDF and delivery

Status: in progress (code done Dec 5, 2026; refunds wait for payments, api/18; the WhatsApp template needs Meta's approval, setup/02) · Phase: pilot (free reports) · Depends on: workers/06, workers/04

## Goal
Each report snapshot becomes a PDF stored privately, and the buyer gets a link to it on the page and, if they asked, on WhatsApp.

## Decisions
- **Puppeteer renders an HTML template,** as in the tech doc.
- **One template for the PDF and the web report page** (`packages/report-template`), so they never look different.
- **PDFs run on their own queue with low concurrency** (1–2 at a time), because headless Chrome uses a lot of memory.
- **Stored in the private `reports` bucket** and served by short-lived signed URLs, as the tech doc says.
- **The PDF carries a QR code** that opens the report's verification page, so a printed copy can be checked. PakWheels inspection reports do the same.
- **If the PDF fails** after retries, the order goes to admin (admin/17: shown as "PDF failed", where "Resend report" tries again) and is refunded automatically, as in the tech doc's buying flow.

### Decided while building (Dec 5, 2026)
- **The template package, not the web app's print page** (web/10 had proposed Puppeteer printing `/reports/[orderId]/print`): there's no web app yet, and a shared package keeps the PDF independent of the site being up. `packages/report-template` has `<ReportDocument snapshot locale verification>` (React, Tailwind classes), which web/09 renders on the page, and `renderReportHtml()`, one self-contained HTML document for the PDF.
- **Tailwind without a build step:** `pnpm --filter @carfax/report-template generate` compiles the classes the template uses, with the Carfax theme (`@carfax/tailwind-config`) and A4 print rules, into `src/report-css.ts`, which is committed. A test fails if it's out of date, like `theme.css`. The bundled worker never reads Tailwind files at runtime.
- **Urdu:** right to left, with `<bdi>` and Unicode isolates around dates, numbers, plates and URLs (otherwise "2025-01-01" shows as "01-01-2025"), and line height 2.3 for every Urdu text, which Nastaliq needs. Checked by rendering both languages to images.
- **`puppeteer-core` and a system Chrome,** not Puppeteer's own download (install scripts are blocked, and the image would carry two browsers). `CHROME_PATH`, or the first of Alpine's chromium, Debian's chromium, Google Chrome. The worker image installs `chromium`, `font-noto` and `font-noto-arabic`. One browser per worker process, started on first use and again after a crash; each PDF gets its own page, with JavaScript off and every network request refused (the HTML is self-contained).
- **Own queue:** `pdfs` / `render-report { orderId }`, concurrency `PDF_CONCURRENCY` (default 1). The report builder queues it once the snapshot is saved; `report-sweep` also queues built orders without a PDF after 2 minutes.
- **Stored** in the private `reports` bucket as `<orderId>/<verifyCode>.pdf` (`report_orders.pdf_key`). Signed download URLs are the API's job (api/17, web/10).
- **Verification code:** 8 characters without 0/O/1/I (`report_orders.verify_code`, unique), printed under the QR code. The QR opens `PUBLIC_WEB_URL/v/<code>`, the verification page (web/10).
- **Then:** the order becomes `delivered` (a refunded or cancelled one keeps its status), and if it has `buyer_phone`, a `report` message is queued: template `carfax_report_ready` (car, plate, link to `PUBLIC_WEB_URL/reports/<orderId>`), with SMS fallback (`messages.report_order_id`). The language is the order's new `locale` column (`en` default), which api/16 sets from the site's language. Migration 0018.
- **Failure:** retried with the queue's backoff (5 tries). After the last one the order gets `pdf_error`, the sweeper leaves it, and an audit log entry (`report.pdf_failed`) tells ops; for a paid order its note says to refund. **The refund itself waits for payments (api/18).**

## Scope
**In:**
- `packages/report-template` (React component rendered to static HTML), with Urdu and English
- PDF job: render, upload, save `pdf_key`, mark the order `delivered`
- WhatsApp or SMS message with the link, through workers/04
- Failure path to refund and admin

**Out (later items):**
- The report web page (web/09), which uses the same template

## Steps
1. Build the template with sample snapshots.
2. Add Puppeteer and Chromium to the worker image; check memory use.
3. Write the PDF job and the upload.
4. Add the delivery message.
5. Add the failure path.

## Files and folders touched
- `packages/report-template/*`, `workers/src/reports/pdf.ts`, `infra/Dockerfile`

## Done when
- [x] A paid order produces a PDF in under 30 seconds (under 4 seconds in the tests, from the order to the stored PDF and the WhatsApp link)
- [ ] The PDF and the web page show the same content (the same `ReportDocument`; checked when web/09 uses it)
- [ ] The QR code opens the right report (it encodes `/v/<verify_code>`; the page is web/10)
- [x] A forced failure leads to ~~a refund and~~ an admin entry (`workers/test/pdfs.test.ts`); the refund comes with api/18
- [ ] Meta approves `carfax_report_ready`

## Open questions
- None

## From workers/06 (Dec 5, 2026)
- Queue the PDF job at the end of `buildOrderReport` (`workers/src/reports/build.ts`, marked there), render from `report_orders.report_snapshot` (`ReportSnapshotSchema`), and set the order `delivered` here. City codes and work types need i18n labels; the "only what partner workshops recorded" statement isn't in the snapshot.

## From web/10 (Dec 6, 2026)
- `PdfRenderer.render(html, { footer })` now prints a footer on every page; `makeOrderPdf` passes `reportPdfFooter(locale, verifyCode)` (verification code and page number). The verification page is `/v/<code>`, backed by `GET /v1/public/verify/:code`.
