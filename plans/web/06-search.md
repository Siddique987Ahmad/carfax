# web/06 — Search box and number normalisation

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: web/03

## Goal
A buyer can type a plate or chassis number however it's written, and the search finds the right car.

## Decisions
- **A plate search finds the car that has the plate now (db/04b),** because plates can move between cars. The report covers that car's whole history, including jobs under its earlier plates.
- **One search box for both kinds of number.** The site guesses the type (chassis numbers are long and contain a dash or many digits), with a small switch to correct it.
- **Use the shared normalisation functions** from `packages/shared` (`normaliseRegNo` from admin/11, plus `normaliseChassisNo`), so the site, the garage app and the admin panel all match numbers the same way.
- **Searching needs no login.** Login is asked for only when the buyer opens a report (web/08).
- **Search goes to a result URL** (`/check/LEA1234`) so it can be shared, but those pages are marked `noindex`, so search engines don't list every plate.

## Scope
**In:**
- Search box component (landing page and header), with format hints ("e.g. LEA-1234 or NZE161-0123456")
- Client-side check for obviously wrong input, then a redirect to `/check/[number]`
- `normaliseChassisNo` added to `packages/shared`, with tests
- Every search is logged by the API with hit or miss, for the "searches that find a history" metric (admin/16)

**Out (later items):**
- What the result page shows (web/07)

## Steps
1. Add `normaliseChassisNo` and tests for common formats.
2. Build the search box with type detection and the switch.
3. Add the `/check/[number]` route (placeholder until web/07).

## Files and folders touched
- `packages/shared/src/utils/identifiers.ts` (`detectVehicleNumberKind`, `normaliseVehicleNumber`) and its tests
- `apps/web/src/components/SearchBox.tsx` (replaces `SearchForm.tsx`), `HeaderSearch.tsx`, `apps/web/src/lib/check-path.ts`, `apps/web/src/lib/search.ts`
- `apps/web/src/app/[locale]/check/[number]/page.tsx`, `apps/web/src/app/[locale]/search/page.tsx`, landing page, layout header
- `packages/i18n` `web.search.*`, `web.check.*`; test `apps/web/test/search.test.ts`

## Done when
- [x] `LEA-1234`, `lea 1234` and `LEA1234` all go to the same result page (`/check/LEA1234`; other spellings in the URL redirect there)
- [x] A chassis number is detected as a chassis number
- [x] Result pages carry `noindex` (`noindex, nofollow`; `/search` too)

## Decided while building (Dec 6, 2026)
- **`normaliseChassisNo` already existed** (from api/15). Added `detectVehicleNumberKind` and `normaliseVehicleNumber(input, kind?)` next to it. The guess: chassis if the cleaned number is 11+ characters or has 7+ digits, else plate (a plate with a year, `LEA-12-1234`, is 9 characters and 6 digits).
- **URL:** `/check/<normalised>`; `?type=plate|chassis` only when the buyer overrode the guess, so the usual URL is short. Any other spelling (`/check/lea-1234`, a needless `?type=`) gets a permanent redirect to the clean URL; a number that can't be either kind is a 404.
- **Works without JavaScript:** the box is a GET form to `/search`, which normalises and redirects (307) or shows the reason the number was refused. With JavaScript it checks in the browser and goes straight to `/check/...`.
- **Header box:** compact, on every page except the landing page (which has the big one), and hidden below the `sm` width so the header fits a small phone.
- **The type switch only changes how the website reads the number.** The API (api/15) looks a query up as a plate first, then as a chassis number, so it doesn't need the type.
- **The search isn't logged yet, because the website doesn't call the API yet.** `/check` is a placeholder; web/07 calls `GET /v1/public/search`, and the API logs each search with hit or miss (api/15). See the note in web/07 about calling it from the browser.
- The placeholder is just `LEA-1234` (a mixed Urdu/Latin placeholder garbles in a left-to-right field); the examples sit in the hint line under the box.

## Open questions
- Is a Punjab plate unique without its registration year? If not, the search needs a year field (same question as admin/11).

## From api/15 (Dec 6, 2026)
- `GET /v1/public/search?q=` is built (no sign-in): `{ query, found, car: { make, model, year } | null, records: '1-2' | '3-5' | '6+' | null, latestRecordYear }`. `query` is the normalised plate or chassis to show back ("Showing results for LEA1234"). 3–40 characters, else 400. Over 5 searches an hour from one IP it needs the Turnstile token (403 `human_check`), and over 20 it's 429.

## From web/03 (Dec 6, 2026)
- `/search` exists as a placeholder (`apps/web/src/app/[locale]/search/page.tsx`); the landing page's `SearchForm` sends `?q=` there with a plain GET. Replace the placeholder with the real search (`GET /v1/public/search?q=`, api/15).
