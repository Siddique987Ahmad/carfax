# web/05 — Garage sign-up page

Status: built (Dec 6, 2026); the Play Store link and screenshots wait for the garage app's listing · Phase: pilot · Depends on: web/02

## Goal
A workshop owner who hears about the app (from another garage, a market association or a WhatsApp forward) can apply to join in under a minute, and the ops team sees the application.

## Decisions
- **Lead with money, not data,** as the product doc says: reminders that bring customers back, a professional bill on WhatsApp, free forever.
- **The form is short:** owner name, phone, garage name, city, area/market, type of work. Everything else is collected in person when the team installs the app.
- **The application creates a `pending` garage,** which shows up in the admin garages list (admin/07).
- **Urdu first on this page.** Most garage owners will read it in Urdu, so the Urdu version is the main one and English is the translation.

## Scope
**In:**
- `/garages` page: benefits, short video or screenshots of the app, testimonial from a pilot garage when we have one
- Sign-up form with phone verification by OTP (stops fake applications)
- Play Store link to the garage app
- Thank-you screen saying the team will call within a set time

**Out (later items):**
- Approval flow (admin/08), in-app onboarding (garage-app plans)

## Steps
1. Write the page copy (Urdu first).
2. Build the form using the shared Zod schema for a garage application.
3. Call the API's garage application endpoint (api: garages topic), with OTP verification.
4. Add the Play Store link and the thank-you screen.

## Files and folders touched
- `apps/web/src/app/[locale]/garages/page.tsx`, `apps/web/src/components/GarageSignupForm.tsx`, `apps/web/src/lib/garage-signup.ts`, `apps/web/src/lib/config.ts`, `apps/web/src/lib/site.ts`, landing page card link
- `packages/shared/src/schemas/garage-application.ts` (`GarageApplicationSchema`, `GARAGE_SPECIALTIES`)
- `apps/api/src/garages/*` (`POST /v1/garage/applications`), `limits.ts` (`garageApplication`)
- `packages/db` `garages.specialties` (migration 0035), `packages/i18n` `web.garages.*`
- Tests: `apps/api/test/garages.test.ts`, `apps/web/test/garages.test.tsx`, `config.test.ts`, `seo.test.ts`

## Done when
- [x] An application appears in the admin list as `pending` (it's a normal `pending` garage; tested in the API)
- [x] The same phone can't apply twice (409, shown as "already applied")
- [x] The page works well on a cheap Android phone over a slow connection: no images, the form's strings only (not the dictionaries), checked at 360px in Urdu. Lighthouse not run (see web/03).

## Decided while building (Dec 6, 2026)
- **The endpoint is `POST /v1/garage/applications`,** signed in. The browser asks for a login code (`/v1/auth/otp/request`, `audience: web`, with the Turnstile header), verifies it, then applies with the access token it got back. The phone in the form must be the signed-in phone (403 otherwise), which is what makes OTP verification mean something. It reuses api/05's `create`, so the one-garage-per-owner rule gives "one application per phone" (409).
- **Area or market is stored as the garage's `address`;** type of work goes into a new `garages.specialties text[]` column (migration 0035) with codes from `GARAGE_SPECIALTIES` (general, engine, electrical, AC, denting and paint, tyres, oil change). The owner's name is saved on the user if they had none.
- **Turnstile:** new optional `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, required when `SITE_ENV=production`. Without it the form sends a placeholder token, which only an API without `TURNSTILE_SECRET_KEY` accepts (local and CI).
- **Play Store link:** new optional `NEXT_PUBLIC_GARAGE_APP_URL`; the link on the thank-you screen is hidden until it's set.
- **Thank-you screen promises a call within 2 working days.** Change the text in `web.garages.thanksText` if ops want a different promise.
- **Any city in `CITIES` can apply,** not only covered ones: ops decide whether to call.
- **Rate limit** `garageApplication`: 5 per IP per hour.
- **Not done:** screenshots or a video of the app (no assets yet) and a pilot testimonial; the trust-signal list of garages (open question below) is not built. Admin/07's list doesn't show `specialties` yet.
- Empty values in `.env` (`KEY=`) now count as not set in the website's config.

## Open questions
- Should the page show which garages already use the app (a trust signal)? Only if those garages agree.

## From web/03 (Dec 6, 2026)
- Link the landing page's "For workshops" card (`apps/web/src/app/[locale]/page.tsx`) to the sign-up page, and add the page to `PUBLIC_PAGES` (`src/lib/site.ts`) for the sitemap.
