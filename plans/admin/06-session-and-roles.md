# admin/06 — Session, route guards and roles

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/05

## Goal
A signed-in admin stays signed in safely, and each role sees only the screens and buttons it's allowed to use.

## Decisions
- **Queues (from workers/01):** `queues.manage` (super admin) guards `/v1/admin/queues*`. Show counts, the failed list and a retry button in the panel, or mount Bull Board here once the panel has a session.
- **From api/04:** the API side is built. `@AdminPermission('…')` checks `ADMIN_PERMISSIONS` against the user's platform roles, read fresh from the database on every request, so a role removed in admin/14 applies at once. This item only adds the admin panel's guards and the `can()` hook.
- **Tokens as in the tech doc:** an access token (15 minutes) kept in memory only, and a refresh token (30 days, shortened to **12 hours for admin**) in an httpOnly, Secure cookie.
- **Same site for cookies.** Put the API and admin on the same parent domain (`api.<domain>.pk`, `admin.<domain>.pk`) so the cookie can be `SameSite=Lax`. Avoid cross-site cookies.
- **Role names:** the `user_roles` table (db/02) holds `admin`, `ops` and `support`, and one person can hold more than one role. In the UI, `admin` is shown as "Super admin."
- **One permission map** in `packages/shared` (e.g. `garages.approve: ['admin','ops']`), used by both the API guards and the UI. The UI hides what a role can't do; the API still refuses it.

| Permission | Super admin | Ops | Support |
|---|---|---|---|
| View garages, jobs, cars | ✓ | ✓ | ✓ |
| Approve/suspend garages, review jobs | ✓ | ✓ | — |
| Correct/merge cars | ✓ | ✓ | — |
| Disputes | ✓ | ✓ | ✓ |
| Refunds, dealer credits | ✓ | — | — |
| Team and audit log | ✓ | — | — |

### Decided while building (Dec 5, 2026)
- **The permission map was already there:** `ADMIN_PERMISSIONS` and `can()` in `@carfax/shared` (api/04). The API guard and the admin UI both read it; nothing was moved.
- **The refresh cookie `carfax_admin_refresh`:**
  - `HttpOnly`, `SameSite=Strict`, `Secure` in production, `Path=/v1/auth`.
  - It has its own name, separate from the website's `carfax_refresh`, so one browser can be signed in to both.
  - It's set by `/v1/auth/2fa/verify`, `/2fa/recovery` and `/refresh`. Admin responses no longer contain `refreshToken`.
  - `POST /v1/auth/refresh` and `/logout` take `{ audience: 'admin' }` to read this cookie instead of the website's.
- **12 hours, counted from sign-in:** refreshing doesn't extend it. Every rotated token keeps the first token's `expires_at` (`ADMIN_REFRESH_HOURS`). Staff sign in once per working day.
- **CORS now allows credentials** (`credentials: true`), still only for the origins in `CORS_ORIGINS` (or the local Vite ports in development). `localhost:5173` and `localhost:3000` count as the same site, so the Strict cookie also works in development.
- **Session in the app:**
  - `src/auth/session.ts` is a small store read with `useSyncExternalStore`. It has the states `unknown`, `loading`, `signedOut`, `expired` and `signedIn` (the latter holding the user from `/v1/auth/me`).
  - On load, the first guard calls `restoreSession()`: a refresh from the cookie, then `/me`.
  - The API client's fetch (`lib/api.ts`) handles a **401 with one silent refresh** and sends the request again. Several failing requests share one refresh. Calls to `/v1/auth/*` are left alone.
  - If the refresh fails, the session becomes `expired`, which shows **"Session expired"** with a "Sign in again" link.
  - Sign-in returns to `?next=` (`safeNext` only allows paths inside the app).
  - When a session ends, the query cache is cleared.
- **Sign-out everywhere:** `POST /v1/auth/logout` revokes the token family and clears the cookie, and a `BroadcastChannel` (`carfax-admin-session`) signs out the other tabs. Signing in in one tab lets the others pick the session up.
- **Guards:**
  - `RequireAuth` wraps every route but `/login`.
  - Each menu item in `nav.ts` has an optional `permission`, which filters the menu (sidebar, bottom bar and "More") and wraps the route in `RequirePermission`. A blocked route shows "Not allowed" instead of a redirect.
  - `useCan()` is for hiding buttons.
  - Menu permissions: Garages `garages.view`, Flagged jobs `jobs.view`, Cars `cars.view`, Orders `orders.view`, Team `team.manage`, Audit log `audit.view`. Dashboard and the UI demo are open to every team member.
- **Account menu:** shows the person's name (or phone) and their roles, with `admin` as "Super admin", plus Sign out.

## Scope
**In:**
- Silent refresh on app load and when a request gets a 401, logout, and a "session expired" screen
- `RequireAuth` and `RequirePermission` route guards; menu items filtered by permission
- `can(permission)` hook for hiding buttons
- The permission map in shared code, used by NestJS guards

**Out (later items):**
- Managing team members (admin/14)

## Steps
1. Set up the refresh cookie for the admin audience on the API.
2. Build an auth context: load the session, refresh it, log out.
3. Add the permission map and the `can()` helper to `packages/shared`.
4. Add the route guards and filter the navigation.
5. Make the NestJS role guard read the same map.

## Files and folders touched
- `apps/api/src/auth/{auth.controller,token.service}.ts`, `apps/api/src/app.ts` (CORS), `packages/api-client` (`credentials`), `apps/admin/src/auth/*`, `apps/admin/src/lib/api.ts`, `apps/admin/src/layout/*`, `apps/admin/src/router.tsx`

## Done when
- [x] Reloading the page keeps the user signed in; logout clears the session everywhere
- [x] A support user can't see or open super-admin pages, and the API returns 403 if they try
- [x] An expired session redirects to login and returns to the same page afterwards

## Open questions
- Confirm the domain plan (also asked in admin/01).
