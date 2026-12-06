# web/02 — English and Urdu

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: web/01

## Goal
The buyer's path (landing, search, preview, report) works in English and Urdu, and adding more translated pages later doesn't change any URL.

## Decisions
- **Both languages from the start, English as the default.** Reasons:
  - The garage app is already bilingual, so `packages/i18n` exists.
  - Car owners will reach the site from WhatsApp links sent by garages, and many will be more comfortable in Urdu.
  - Changing URLs later would lose search ranking, so the routes must be right from day one.
- **Only the buyer's path is translated at first.** Dealer pages and legal pages start in English; legal text in Urdu waits for the lawyer's review.
- **Locale in the URL:** `/` (English) and `/ur/...` (Urdu, right-to-left), with `hreflang` tags for search engines.
- **The Urdu font loads only on `/ur` pages,** because Nastaliq fonts are large and would slow down every page on low-end phones.
- **Plates, chassis numbers and kilometres stay in Latin digits** in both languages, because that's how they're written on plates and documents.

## Scope
**In:**
- next-intl (or a similar library) with locale routing and `hreflang`
- Message files from `packages/i18n` (shared with the garage app)
- Right-to-left layout for `/ur` using Tailwind's logical properties (`ms-`, `me-`, `ps-`, `pe-`)
- Language switch in the header that keeps the current page
- Urdu font loaded only for `/ur`

**Out (later items):**
- The page texts themselves (each page item adds its strings in both languages)

## Steps
1. Add the i18n library and `[locale]` route segment.
2. Wire message files from `packages/i18n`, with a type-checked key list so a missing translation fails the build.
3. Add right-to-left support and the font split.
4. Add the language switch and `hreflang` tags.

## Files and folders touched
- `apps/web/src/app/[locale]/{layout,page}.tsx`, `apps/web/src/app/global-not-found.tsx`, `apps/web/src/proxy.ts`, `apps/web/src/i18n/locales.ts`, `apps/web/src/components/LanguageSwitch.tsx`, `apps/web/next.config.ts`, `packages/i18n/src/locales/{en,ur}/web.json` + `index.ts`; tests `apps/web/test/{locales,proxy}.test.ts`, `packages/i18n/src/index.test.ts`

## Done when
- [x] `/` and `/ur` both render the placeholder in the right language and direction
- [x] A missing Urdu string fails the type-check
- [x] English pages don't download the Urdu font

### Decided while building (Dec 6, 2026)
- **No next-intl:** the site uses `@carfax/i18n`'s own `t()` (the same messages and type-checked keys as the garage app, PDFs and messages), through `translator(locale)` in `src/i18n/locales.ts`. Pages are server components, so no translation code goes to the browser.
- **Routing:** pages live under `app/[locale]`. `src/proxy.ts` (Next 16's middleware) rewrites English addresses to `/en/...` so `/search` stays `/search`, redirects `/en/...` to the unprefixed URL (308, one URL per page), and passes `/ur/...` through. It also sets an `x-carfax-locale` request header for code without route params.
- **404:** the root layout is under `[locale]`, so a `[locale]/not-found` couldn't render inside it (Next returned its error shell). `app/global-not-found.tsx` (`experimental.globalNotFound`) renders the 404 on its own, in the visitor's language from the proxy header.
- **hreflang:** `alternates(path, locale)` gives canonical, `en`, `ur` and `x-default`; each page sets it in `generateMetadata`.
- **Urdu font:** Noto Nastaliq Urdu from `next/font/google` with `preload: false`, its CSS variable set only on `/ur` pages' `<html>`. English pages have no preload and nothing uses the font, so browsers don't download it (checked on the built site). `font-urdu` is the Tailwind utility; Urdu body text also gets `leading-loose` for Nastaliq.
- **Messages:** a `web` namespace in `packages/i18n` (`web.json`); each page item adds its keys there. The Urdu copy here is a first draft: the open question below still stands.
- Plates, chassis numbers and kilometres: nothing translates them yet; pages that show them (web/06 onwards) keep Latin digits.
- `next.config.ts` sets `agentRules: false` and `experimental.agentUpgrade: false`, so `next dev` doesn't write an `AGENTS.md` into the app.

## Open questions
- Who reviews the Urdu copy? Machine translation isn't good enough for the report's warnings.

## From web/01 (Dec 6, 2026)
- The app is `apps/web` (Next.js 16 App Router). The root layout (`src/app/layout.tsx`) sets `<html lang="en">` and holds the header and footer; make it locale-aware here. Config is `src/lib/config.ts`.
