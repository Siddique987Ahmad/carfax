# web/10 — PDF download and QR verification

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: web/09, workers/07

## Goal
A buyer can download the report as a PDF to show a seller or a bank, and anyone holding the PDF can scan its QR code to check it's genuine and unchanged.

## Decisions
- **One layout for page and PDF.** The PDF worker (workers/07, Puppeteer) renders a print version of the same report page (`/reports/[orderId]/print`, opened with a short-lived signed token), so the two can never disagree.
- **Each report gets a QR code and a short verification code.** The QR code opens `/verify/[code]`. This idea comes from PakWheels' inspection reports.
- **The verification page shows only a summary:** car, generation date, number of records and warnings, never the full report. Someone holding a forged PDF can see at once that the summary doesn't match.
- **PDFs are stored in the private bucket** and downloaded through a short-lived signed URL.

## Scope
**In:**
- Print route with print CSS (A4, page breaks between sections)
- "Download PDF" button: asks the API for the PDF and shows "preparing…" if it isn't ready
- QR code and verification code on every page of the PDF
- Public `/verify/[code]` page (`noindex`)

**Out (later items):**
- Rendering itself (workers/07)

## Steps
1. Build the print route and print styles.
2. Add the signed-token check so only the worker can open the print route without a session.
3. Add the QR code and the verification page.
4. Add the download button and its waiting state.

## Files and folders touched
- `apps/web/src/app/[locale]/v/[code]/page.tsx`, `apps/web/src/components/VerifyCard.tsx`, `apps/web/src/components/report/PdfBox.tsx` (in `ReportView`)
- `apps/api/src/reports/*`: `GET /v1/public/verify/:code` (`VerifyReportController`, `ReportService.verify`), limit `verifyReport`
- `packages/report-template/src/footer.ts` (`reportPdfFooter`), `break-after-avoid` on section headings, chart label size; `workers/src/reports/{pdf,deliver}.ts` (footer on every page)
- `packages/i18n` `web.verify.*`, `web.reportPage.pdf*`
- Tests: `apps/api/test/report-verify.test.ts`, `apps/web/test/pdf-verify.test.tsx`, `workers/test/pdfs.test.ts`, `packages/report-template/test/report-template.test.ts`
- No print route (workers/07 prints the template directly)

## Done when
- [x] The PDF looks the same as the page and prints cleanly on A4 (same template; checked the dev car LEV2050's PDF in English and Urdu: A4, 2 pages, the records heading kept with its table, code and page number on every page)
- [x] Scanning the QR code opens the right verification summary (the QR and printed link are `/v/<code>`, and the API's summary for that code matched the PDF; not scanned with a phone camera here)
- [x] An edited PDF (changed mileage) visibly disagrees with its verification page (the page shows the latest reading, record count, dates and warnings, so a changed number doesn't match)

## Decided while building (Dec 6, 2026)
- **The verification page is `/v/<code>`** (what workers/07 prints), not `/verify/<code>`. It loads `GET /v1/public/verify/:code` in the browser (30 checks per IP an hour, so codes can't be guessed in bulk; codes are case-insensitive).
- **What it shows:** the code, car (make, model, year), plate, chassis last 4, report date, number of records, first and latest record dates, latest odometer reading, and the counts of mileage warnings, body-work records and records under review. Never the records themselves. This answers the open question: the warning counts are shown, not their details.
- **A refunded or cancelled report says it was withdrawn.** An unknown code says the PDF isn't genuine if the code was typed right.
- **Every PDF page has a footer** with the verification code and "Page 1 / 2" (Chrome's footer template, `reportPdfFooter`), so a page taken from another report shows a different code. The QR stays on page 1 only.
- **Download button:** shown when the PDF is ready. Each click asks the API for a fresh link (they last 5 minutes). While the PDF is being made it says "preparing" and checks every 5 seconds for up to 3 minutes. A failed PDF says the team has been told. The page also shows the verification code and its `/v/` link in the buyer's language.
- **The report page itself still has no QR code** (`verification` stays optional in `ReportDocument`); the code and link are shown under it instead, so the page doesn't need the QR library.
- **Existing PDFs keep their old look.** PDFs made before today have no footer and the chart's old scale. They aren't re-made automatically.

## Open questions
- Should the verification page show the report's warnings? Proposed: yes; it's the most useful part for a second buyer.

## From workers/07 (Dec 5, 2026)
- The PDF isn't printed from a web page: workers/07 renders `@carfax/report-template` (the same `ReportDocument` web/09 uses) and prints it with headless Chrome. No print route or print token is needed.
- The QR code and the printed code point to `/v/<verify_code>` (`report_orders.verify_code`, 8 characters, no 0/O/1/I). The PDF is at `report_orders.pdf_key` in the private `reports` bucket; serve it with a short-lived signed URL (api/17).

## From api/17 (Dec 6, 2026)
- The PDF link is `pdf.url` from `GET /v1/reports/:orderId`, signed for 5 minutes: fetch the report again for a fresh link rather than storing it.

## From web/09 (Dec 6, 2026)
- The report page (`apps/web/src/components/report/ReportView.tsx`) has no QR or code yet: `ReportDocument`'s `verification` is now optional. Add the PDF download (`view.pdf.url` when `pdf.status` is `ready`) and pass `verification` once `verifyCode` is set.
