# web/08 — Buyer login by phone OTP

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: web/07, api/03

## Goal
A buyer signs in with their phone number only when they open a report, so we know whose report it is, and can follow up to ask whether they'd pay.

## Decisions
- **From api/03:** the refresh token arrives as the `carfax_refresh` httpOnly cookie (path `/v1/auth`), so the website never sees it; call `POST /v1/auth/refresh` with credentials included. The access token (15 minutes) stays in memory, not localStorage.
- **Login is asked for at the moment of opening a report,** never to search. Every step before that stays open.
- **Same OTP endpoints as the apps** (api/03), with `audience: "web"`. The first successful login creates a `buyer` user.
- **Tokens:** the access token is held in memory, and the refresh token is in an httpOnly, Secure, `SameSite=Lax` cookie on the shared parent domain (same plan as admin/06).
- **One login for every role.** If the phone belongs to a dealer or a car owner, the same login opens their pages too (web/15, web/16).
- **Ask for a name only if needed.** The phone number is enough to deliver a report.

## Scope
**In:**
- Login dialog (phone → code) that opens from the preview page and returns to it
- Session handling in Next.js: reading the session on the server for private pages, silent refresh, logout
- Account menu in the header (My reports, logout)

**Out (later items):**
- Dealer and owner pages (web/15, web/16)

## Steps
1. Build the login dialog with the shared form helper and OTP endpoints.
2. Add server-side session reading for private routes.
3. Add silent refresh and logout.
4. Return the user to the page they came from after login.

## Files and folders touched
- `apps/web/src/auth/session.tsx` (`SessionProvider`, `useSession`), `apps/web/src/lib/login.ts`
- `apps/web/src/components/LoginDialog.tsx`, `SignedInGate.tsx`, `AccountMenu.tsx`; layout (provider and menu)
- `apps/web/src/app/[locale]/check/[number]/report/page.tsx` (sign-in step), `account/reports/page.tsx` (placeholder for web/14)
- `packages/i18n` `web.login.*`, `web.account.*`, `web.report.*`; test `apps/web/test/login.test.tsx`
- No `middleware.ts`: see below

## Done when
- [x] A buyer can log in from the preview page and comes back to the same car (sign-in happens on `/check/<number>/report`, so they never leave it)
- [x] Reloading keeps the session; logout ends it (tested with a faked API; CORS with credentials checked against the real API)
- [x] OTP limits from the tech doc apply (5-minute expiry, 5 tries): enforced and tested by the API (api/03); the site shows the tries left and "ask for a new code" 

## Decided while building (Dec 6, 2026)
- **The session lives in the browser, not on the website's server.** The refresh cookie belongs to the API's host (path `/v1/auth`), so the Next.js server never sees it, and no `middleware.ts` can read it. `SessionProvider` (around every page) asks `POST /v1/auth/refresh` with credentials included on load, keeps the 15-minute access token in memory only, and refreshes a minute before it expires. Private pages use `SignedInGate`: their content renders in the browser after sign-in, and the API checks every call. Server-side session reading can come later if a page needs server rendering with private data; it would need the API to share the cookie with the site's domain.
- **No refresh request for visitors who never signed in.** A `carfax.signedIn` flag in localStorage (a hint, no token) is set at sign-in and removed at logout. Without it the page doesn't call refresh, so cheap phones skip a request that would only answer 401.
- **The sign-in step is inline on `/check/<number>/report`,** not a popup. Simpler on small screens, and the URL already is "this car". After sign-in the page shows what's next (payment is web/13, the report web/09).
- **"Send by SMS instead"** on the code step uses the API's `channel: 'sms'`; each code request needs a new human check (Turnstile).
- **Account menu:** only when signed in (sign-in is never asked for just to browse): the phone in local format, "My reports" (`/account/reports`, a signed-in placeholder for web/14) and "Log out".
- Not done: asking for a name (not needed to deliver a report), and the WhatsApp copy of the report (open question below).

## Open questions
- Should the report also be sent to the buyer's WhatsApp after login (needs workers/04)? Proposed: yes, once WhatsApp is live.

## From api/14 (Dec 6, 2026)
- The API checks Cloudflare Turnstile: send the widget's token in the `x-turnstile-token` header. A code request with `audience: web` always needs it; search needs it from the 6th try in an hour. Without a valid token the API answers 403 with `details.reason: 'human_check'`; over a limit, 429 with `details.retryAfterSeconds`.

## From web/07 (Dec 6, 2026)
- "Open the full report" on the preview links to `/check/<number>/report` (`apps/web/src/app/[locale]/check/[number]/report/page.tsx`), a placeholder now. Put the sign-in step there; after login the buyer stays on that URL, so they come back to the same car.
- `HumanCheck` (`apps/web/src/components/HumanCheck.tsx`) is the Turnstile widget for the code request (`audience: web` always needs a token). Mount a new one (change its `key`) after each use; `GarageSignupForm` shows how.

