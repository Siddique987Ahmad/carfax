# admin/05 — Second factor (authenticator app)

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/04

## Goal
Admin login needs an authenticator-app code as well as the phone OTP, so a stolen SIM or WhatsApp account isn't enough to get in. The tech doc requires this.

## Decisions
- **TOTP** (Google Authenticator, Microsoft Authenticator and similar), with no paid service.
- **Must be set up on first login.** No access until it's set up.
- **10 one-time recovery codes,** shown once and stored hashed.
- **The TOTP secret is encrypted** in the database with a key from the secret store.
- **A super admin can reset another member's second factor.** The reset is audited.

### Decided while building (Dec 5, 2026)
- **No migration:** `users.totp_secret_enc`, `users.totp_enabled_at` and `admin_recovery_codes` already came from db/02.
- **TOTP written in-house, not otplib** (`apps/api/src/auth/totp.ts`, about 80 lines on `node:crypto`). It follows RFC 6238: HMAC-SHA1, 30-second steps, 6 digits, ±1 step of clock drift, 160-bit secrets. It's tested against the RFC's own test vectors. **A code can't be reused:** Redis remembers the last step used per user, so the same code fails a second time even within its 30 seconds.
- **Secret encryption:** AES-256-GCM. The key is derived from the new **`TOTP_ENCRYPTION_KEY`** setting (required, at least 32 characters; set in `.env.example`, CI and the turbo passthrough). The stored format is `v1.<iv>.<tag>.<data>`. Changing the key means every admin must set up their authenticator again.
- **The "2FA pending" ticket** is an opaque random token kept in Redis for 5 minutes, not a JWT. It allows **5 wrong codes** (authenticator or recovery) and is then deleted (`OTP_LOCKED`), so the sign-in starts again from the phone. It's single use. An expired or used ticket gets 401 with `reason: 'ticket'`. Each step checks again that the person is still an active team member.
- **API:**
  - `POST /v1/auth/otp/verify` with `audience: 'admin'` now returns `{ secondFactor: { status: 'setup' | 'required', ticket, expiresInSeconds } }` and **no tokens**. In OpenAPI the response is a `oneOf` of `SignedInDto` and `SecondFactorNeededDto`.
  - `POST /v1/auth/2fa/setup {ticket}` returns `{ otpauthUrl, secret, qrSvg }`; the QR is made on the server with `qrcode`. The secret is saved but stays off until the first code is confirmed. Calling setup again replaces the secret (useful if it was scanned into the wrong app); once the second factor is on, setup returns 409.
  - `POST /v1/auth/2fa/verify {ticket, code}` returns the tokens. On the first sign-in it also returns **`recoveryCodes`** (10 codes like `ABCDE-FGH23`, 50 bits each), shown only this once and stored as SHA-256 hashes.
  - `POST /v1/auth/2fa/recovery {ticket, recoveryCode}` returns the tokens and `recoveryCodesLeft`. A code is used up in a single atomic `UPDATE … WHERE used_at IS NULL`. Upper/lower case and the dash don't matter.
  - Audit log entries: `user.2fa_enabled`, `user.2fa_recovery_code_used`.
- **Reset:** `POST /v1/admin/users/:id/2fa/reset {reason}` needs `team.manage` (super admin only) and a reason of at least 10 characters.
  - It clears the secret and the recovery codes and **signs the member out** of the admin panel (revokes their admin refresh tokens).
  - It writes `user.2fa_reset` to the audit log with the actor, the reason and the before/after state.
  - You can't reset your own second factor.
- **UI (`apps/admin/src/pages/login/`):** the whole sign-in happens on `/login`, as steps in the page's state. The ticket never goes in the URL.
  - Phone, then the phone code.
  - On first sign-in: the QR code (shown as an `<img>` from a data URL, so the server's SVG is never inserted into the page) and the key in groups of 4 for typing in by hand, then an authenticator code.
  - The recovery codes, with Copy and Download buttons and an "I've saved them" checkbox that must be ticked before continuing.
  - On later sign-ins: the authenticator code, or "Lost your phone? Use a recovery code".
  - When locked out or expired: "Start again".
- **Tests:** the API harness's `asUser(phone, 'admin')` goes through setup and the authenticator step by itself.

## Scope
**In:**
- DB: `users.totp_secret_enc`, `users.totp_enabled_at`; a table `admin_recovery_codes` (user_id, code_hash, used_at)
- API: `POST /auth/2fa/setup` (returns a QR code), `POST /auth/2fa/verify`, `POST /auth/2fa/recovery`, `POST /admin/users/:id/2fa/reset`
- UI: setup screen with QR code and confirm, code entry at login, and a "use a recovery code" link
- Tokens are only issued after both factors pass

**Out (later items):**
- Team management screen (admin/14). This item only adds the reset endpoint.

## Steps
1. The new columns and table come from db/02.
2. TOTP service using a well-known library (e.g. otplib), with ±1 step clock tolerance.
3. Change the login flow so OTP verify returns a short "2FA pending" ticket instead of full tokens.
4. Build the setup, verify and recovery screens.
5. Write an audit log entry for every reset.

## Files and folders touched
- `apps/api/src/auth/{totp,secret-box,second-factor.service}.ts`, `auth.controller.ts`, `auth.service.ts`, `apps/api/src/admin/users.controller.ts`, `apps/api/src/config.ts`, `apps/admin/src/pages/login/*`, `apps/admin/src/lib/auth.ts`

## Done when
- [x] A new admin can't reach any page before setting up the second factor
- [x] A wrong authenticator code is refused, and a correct one signs in
- [x] Each recovery code works once only
- [x] A reset appears in `audit_logs`

## Open questions
- None
