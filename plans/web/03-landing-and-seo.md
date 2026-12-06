# web/03 — Landing page and SEO basics

Status: done in code (Dec 6, 2026); Lighthouse and the web/12 budget not measured yet · Phase: pilot · Depends on: web/02

## Goal
A buyer who lands on the site understands in a few seconds what a history report is and why to check a car before buying, and the page can be found on Google.

## Decisions
- **The search box is the first thing on the page.** The landing page exists to get a plate number typed.
- **Lead with the buyer's fear:** rolled-back mileage and hidden accident repairs, the two problems from the product doc.
- **Be honest about coverage.** Say which city is covered and that records come from partner workshops, so a "no records" result doesn't feel like a trick.
- **Rendered on the server, with real text** (not images), so search engines and slow phones both get the content at once.

## Scope
**In:**
- Landing page: search box, what's in a report (with a sample report image), how it works in 3 steps, covered cities, FAQ, links for garages and dealers
- A sample report page (fictional car) that people can open without searching
- Metadata per page (title, description, Open Graph image for WhatsApp sharing), `sitemap.xml`, `robots.txt`
- Structured data for the FAQ

**Out (later items):**
- Search behaviour (web/06), garage sign-up page (web/05)

## Steps
1. Write the copy in English and Urdu (keep it short).
2. Build the sections as server components.
3. Add the sample report page using the report layout from web/09 (static data until then).
4. Add metadata, the Open Graph image, sitemap, robots and FAQ structured data.

## Files and folders touched
- `apps/web/src/app/[locale]/{page,opengraph-image}.tsx`, `apps/web/src/app/[locale]/sample-report/page.tsx`, `apps/web/src/app/[locale]/search/page.tsx` (placeholder), `apps/web/src/app/{sitemap,robots}.ts`, `apps/web/src/components/SearchForm.tsx`, `apps/web/src/lib/{site,sample-report}.ts`, `apps/web/src/proxy.ts`, `packages/i18n/src/locales/{en,ur}/web.json`, `packages/report-template/src/{document,qr}.ts` (new entry without the PDF renderer), `apps/web/test/seo.test.ts`

## Done when
- [x] A link shared on WhatsApp shows the right title, text and image
- [ ] Lighthouse SEO score is 90+ on the landing page
- [ ] The landing page passes the performance budget in web/12

### Decided while building (Dec 6, 2026)
- **Not measured:** Lighthouse (downloading it was blocked here; run `npx lighthouse <url> --only-categories=seo` against a preview) and the web/12 budget (not written yet). The page is server-rendered text with one small form, no client JavaScript of its own beyond the language switch.
- **Sections:** search box first (a plain GET form to `/search`, working without JavaScript), the two fears (rolled-back odometers, hidden accident repairs), what's in a report, three steps, covered cities, workshops and dealers, FAQ with `FAQPage` structured data from the same texts.
- **`/search` is a placeholder** ("search opens soon", the sample report link and the box again) so the form doesn't 404 before web/06. Not indexed.
- **Covered cities** are `COVERED_CITIES` in `apps/web/src/lib/site.ts` (Lahore). City names for all `CITIES` are in `web.cities.*` in both languages.
- **Workshop and dealer sections have no links yet:** their pages are web/05 and the dealer items; add the links there.
- **Sample report:** a fictional Corolla (`src/lib/sample-report.ts`) with one mileage warning and one body-work record, drawn by `ReportDocument` from `@carfax/report-template` (the PDF's component) with a "sample" banner. The package has a new entry `@carfax/report-template/document` (component and `qrSvg`, no `react-dom/server`, which Next refuses in server components). Tailwind scans the package (`@source` in `globals.css`).
- **Share image:** `app/[locale]/opengraph-image.tsx`, 1200×630 PNG (about 45 KB), Latin text only for both languages (the image renderer has no Nastaliq font). The proxy skips `*/opengraph-image`, because link-preview fetchers mustn't hit the `/en` redirect. Pages set `og:url`, `og:type`, `og:site_name`, title and description per language.
- **robots.txt** closes everything unless `SITE_ENV=production`; production allows all but `/search` and lists the sitemap. **sitemap.xml** lists `PUBLIC_PAGES` (add new public pages there) with `hreflang` alternates.
- The landing copy and Urdu are drafts: "free while we build coverage" (FAQ) must change when a city starts charging (api/16).

## Open questions
- Should we also target searches like "auction sheet verification"? That's a different product, so ranking for it could disappoint visitors.

## From web/02 (Dec 6, 2026)
- Pages go in `apps/web/src/app/[locale]/`, as server components: `const t = translator(locale)` with keys from the `web` namespace (`packages/i18n/src/locales/{en,ur}/web.json`; Urdu must have every key or type-check fails). Set `alternates: alternates('/path', locale)` in `generateMetadata` for hreflang. Links: `localePath(locale, '/path')`. Use logical Tailwind classes (`ms-`, `me-`, `ps-`, `pe-`, `text-start`) for right-to-left.
