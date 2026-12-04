# admin/04 — Login with phone OTP

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/03, api/03

## Goal
Team members sign in with their phone number and a one-time code, and nobody outside the team can get in.

## Decisions
- **Built on api/03:** add `admin` to the `auth_audience` enum (db migration) and to `AudienceSchema`; the OTP, token and refresh logic is reused as is. Note that today any user can sign in with the `garage` audience (e.g. the seeded `+923000000001` admin); the admin panel must use the `admin` audience, which is where the staff-only check goes.
- **Same OTP endpoints as the garage app** (`/auth/otp/request`, `/auth/otp/verify`), with an `audience: "admin"` flag.
- **Allowed accounts only.** For the admin audience, the API refuses phones that don't belong to an active user with role `admin`, `ops` or `support`. It returns the same response as for a wrong code, so outsiders can't learn which numbers are staff.
- **Seed the first super admin with a script.** There is no sign-up page for admins.

### Decided while building (Dec 5, 2026)
- **`users.is_active` already existed** (db/02), so the only migration is `0019_admin_audience`: `admin` added to the `auth_audience` enum. The list is now `AUTH_AUDIENCES` in `@carfax/shared` (the enum, the API's `AudienceSchema`, the JWT audience check and the messaging types all read it).
- **"Team member"** = an active user with an `ADMIN_ROLES` role (admin, ops, support): `findStaff()` in `apps/api/src/auth/staff.ts`.
- **An outsider can't tell they're not staff.** A code request for any other phone counts against the same limit and stores a code too, but nobody is sent it. So the outsider gets the same "sent" answer, then the same `OTP_INVALID` with `attemptsLeft` going down, and finally `OTP_LOCKED`, exactly like a team member who typed a wrong code. No user row is created for a stranger. On verify, the team check runs again, so a role removed after the code was sent is refused like a wrong code.
- **Team routes now need an admin-panel session.** `@AdminPermission` routes refuse a garage-app or website token with 403, even when the person holds a team role. Refreshing an admin session also stops working (403, the session is signed out) once the person has no team role left.
- **The refresh token comes back in the response body for now,** as it does for the garage app. admin/06 moves it to an httpOnly cookie with the 12-hour lifetime. Until then the access token stays in memory only, so reloading the page signs you out.
- **The seed command is part of the API build** (`dist/seed-admin.js`), so it also runs in the production image: `pnpm --filter @carfax/api seed:admin --phone=03XXXXXXXXX [--name=…] [--role=admin|ops|support]`. It reads `DATABASE_URL` (and the repo's `.env` locally) and is safe to run twice: it creates or re-activates the user, adds the role, and writes a `staff.seed` audit-log entry. The dev seed's team phones (`+92300000000{1,2,3}`) also work.
- **UI (`apps/admin/src/pages/login/`):**
  - A phone step, checked with `PakistanMobileSchema`.
  - A code step: 6 digits, `autocomplete="one-time-code"`.
  - "Send again" and "Send by SMS instead" appear after a **60 s timer**. The API allows 3 codes per 15 minutes per phone.
  - "Change number" goes back to the phone step.
  - Errors appear under the field instead of as toasts: tries left, locked or expired (the code field is disabled until a new code is requested), "Try again in N minutes" for the rate limit, and no connection.
  - Success goes on to the second factor (admin/05, now done: no tokens are issued until it passes).

## Scope
**In:**
- API: admin audience check on OTP request and verify; a seed command for the first super admin
- DB: `users.is_active` boolean (default true)
- UI: phone screen → code screen, a resend timer, and error messages
- Rate limits as in the tech doc (code expires in 5 minutes, max 5 tries)

**Out (later items):**
- Second factor (admin/05), session storage and route guards (admin/06)

## Steps
1. `users.is_active` comes from db/02.
2. Add the admin audience check to the OTP service.
3. Add `pnpm --filter api seed:admin --phone=...`.
4. Build the two login screens with the shared form helper.
5. On success, continue to the second-factor step (a stub until admin/05).

## Files and folders touched
- `packages/db` (migration 0019), `packages/shared` (`AUTH_AUDIENCES`), `apps/api/src/auth/*` (`staff.ts`, OTP, tokens, controller), `apps/api/src/access/access.guard.ts`, `apps/api/src/seed-admin.ts`, `apps/admin/src/pages/login/*`, `apps/admin/src/lib/auth.ts`, `apps/admin/src/hooks/useCountdown.ts`

## Done when
- [x] The seeded admin can request and enter a code
- [x] A non-staff phone gets the same response as a wrong code, and no code is sent
- [x] The 6th wrong attempt is blocked

## Open questions
- Should admin OTPs go by SMS only (WhatsApp messages can show on linked devices)? Proposed: WhatsApp first, as in the tech doc, and decide after the pilot.
