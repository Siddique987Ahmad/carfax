# web/04 — Terms, privacy and data notice

Status: built (Dec 6, 2026); waiting for the lawyer's review before going live · Phase: pilot · Depends on: web/02

## Goal
Before any report is shown, even a free one, the site says clearly what data is collected, what a report contains and what it doesn't prove, matching the product doc's privacy rules.

## Decisions
- **Three pages:** terms of use, privacy policy, and a plain-language "how our data works" notice.
- **The data notice repeats the product doc's rules word for word where possible:**
  - Reports describe the car, never the person.
  - No owner names, phone numbers or workshop customer details appear in any report.
  - A report shows only what partner workshops recorded; no record is not proof of no accident.
  - Car owners can request their car's record and report a wrong entry.
- **The same notice wording is used on the garage app's job card**, so what customers are told in the workshop matches the website.
- **Nothing goes live until a Pakistani lawyer has reviewed the text** (an open question in the product doc).

## Scope
**In:**
- `/terms`, `/privacy`, `/how-our-data-works` in English (Urdu after the lawyer's review)
- Footer links on every page
- A short version of the disclaimer as a reusable component, used by the preview (web/07) and the report (web/09)
- Cookie and analytics notice, if the lawyer says it's needed (see web/11)

**Out (later items):**
- Owner record requests and disputes (web/16, web/17)

## Steps
1. Draft the three pages from the product doc's rules.
2. Get them reviewed by a lawyer; record the review date on each page.
3. Build the pages and the disclaimer component.

## Files and folders touched
- `apps/web/src/app/[locale]/(legal)/{terms,privacy,how-our-data-works}/page.tsx`, `apps/web/src/content/legal.ts` (the texts), `apps/web/src/components/{LegalPage,CoverageDisclaimer}.tsx`, the footer in `apps/web/src/app/[locale]/layout.tsx`, `apps/web/src/lib/site.ts`, `packages/i18n/src/locales/{en,ur}/{web,notice}.json`, `apps/web/test/legal.test.ts`

## Done when
- [ ] All three pages are live and linked from every page (built and linked from every page's footer; live once reviewed)
- [ ] The lawyer's review date is recorded
- [ ] The disclaimer component is used on the preview and report pages (on the sample report now; web/07 and web/09 add it)

### Decided while building (Dec 6, 2026)
- **Drafts until reviewed.** The texts are in `apps/web/src/content/legal.ts`, each with `reviewedOn: null`. While null, the page shows a "draft, not reviewed by a lawyer" banner and "Not yet reviewed" at the bottom, has `noindex`, and isn't in the sitemap. Recording the date (`reviewedOn: 'YYYY-MM-DD'`) removes the banner, shows "Reviewed <date>", allows indexing and adds the page to `sitemap.xml`. A test checks that unreviewed pages stay out.
- **Placeholders for the lawyer:** `[COMPANY]` and `[LAW]` (the open question about company registration). The privacy policy lists what we actually collect today (phone for sign-in, searches with a 30-day IP code, orders, payments on the providers' pages, claims and disputes, a sign-in cookie, no advertising cookies) and reads retention numbers from `RETENTION_DAYS`, so they can't drift.
- **English only, on both `/x` and `/ur/x`:** the Urdu version comes after the review; `/ur` pages say so and mark the article `lang="en" dir="ltr"`.
- **The data notice quotes the product doc's four rules word for word** (tested).
- **Job card wording is shared:** `notice.jobCard` in `packages/i18n` (English and a draft Urdu), quoted exactly in the data notice (tested). The garage app's job card (garage-app/12) must use that key.
- **`CoverageDisclaimer`** (`web.disclaimer.short` + a link to the data notice) is on the sample report page.
- **No cookie banner:** the site sets only a sign-in cookie, no advertising or analytics cookies yet. Ask the lawyer whether one is needed once web/11 adds analytics.
- **Footer** on every page: How our data works, Privacy policy, Terms of use, in the visitor's language.

## Open questions
- Which law and company name go on the terms? This depends on how the company is registered.
