# admin/14 — Team members and roles

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/05, admin/06

## Goal
A super admin can add, change and remove team members from the panel, instead of running a seed script.

## Decisions
- **Super admin only.**
- **Add by phone number and role.** The new member signs in with OTP and must set up the second factor on first login.
- **Deactivate, don't delete,** so their past actions in the audit log still show who they were.
- **There must always be at least one active super admin.** The API refuses to remove or downgrade the last one.

- **Second-factor reset already exists** (admin/05): `POST /v1/admin/users/:id/2fa/reset {reason}`. The team screen only needs a button for it, using `ConfirmDialog` with a required reason.

## Scope
**In:**
- API: `GET /admin/team`, `POST /admin/team` (phone, name, role), `PATCH /admin/team/:id` (role, active), plus the 2FA reset from admin/05
- UI: team list (name, phone, role, last login, 2FA set up yes/no), add dialog, change role, deactivate, reset 2FA
- All changes audited

**Out (later items):**
- None

## Steps
1. `users.last_login_at` comes from db/02; update it at login.
2. Team endpoints with the last-super-admin check.
3. Team page and dialogs.

## Files and folders touched
- `apps/api/src/admin/team.{service,controller}.ts`, `apps/api/test/admin-team.test.ts`, `apps/admin/src/lib/team.ts`, `apps/admin/src/pages/team/TeamPage.tsx`, `apps/admin/src/components/ConfirmDialog.tsx` (`body` slot), `apps/admin/test/team.test.tsx`

## Done when
- [x] A new ops member can be added and can sign in
- [x] A deactivated member is signed out within 15 minutes (the access token's lifetime) and can't sign in again
- [x] The last super admin can't be removed or downgraded

### Decided while building (Dec 5, 2026)
- **No migration was needed:** `users.last_login_at` and `is_active` exist (db/02), and sign-in already records the last login (api/03, admin/05).
- **Endpoints** (`team.manage`, so super admins only):
  - `GET /v1/admin/team`: name, phone, role, active, authenticator set up, last sign-in.
  - `POST /v1/admin/team` `{phone, name, role}`: any spelling of the phone is accepted. If the number already belongs to a user (e.g. a buyer), that user gets the role, keeping their other roles and their name. A number already on the team gets 409.
  - `PATCH /v1/admin/team/:id` `{role?, isActive?, reason}`.
  - Each member has one team role. Changes are audited as `team.add`, `team.role`, `team.deactivate` and `team.reactivate`, with a reason.
- **Deactivating takes effect at once, not after 15 minutes:** admin routes re-read the user on every request (admin/06), so the old access token is refused straight away. Every refresh token is revoked, and a new sign-in gets no code (`findStaff`).
- **Last super admin:**
  - Refused with 409 when it would leave no active super admin. Every super admin's row is locked first, so two simultaneous changes can't both pass.
  - You can't deactivate yourself.
  - The screen also disables Deactivate for the last one and warns in the change-role dialog.
- **Second-factor reset:** a button using admin/05's endpoint, with the same 10-character reason. It isn't offered for yourself or for someone who has no authenticator yet.
- **`ConfirmDialog` gained a `body` slot** for extra fields (the role picker), since its description is a paragraph.

## Open questions
- None
