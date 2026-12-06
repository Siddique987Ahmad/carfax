# api/14 — Rate limits and abuse protection

Status: done (Dec 6, 2026) · Phase: pilot · Depends on: api/03

## Goal
Bots can't burn money on OTP messages, scrape the car database through search, or overload the API, before the public website goes live.

## Decisions
- **@nestjs/throttler with a Redis store**, so limits hold across several API instances.
- **Limits by IP, by phone and by account**, set per route group in one config file:

| Route group | Limit (starting point) |
|---|---|
| OTP request | 3 per phone per 15 min, 10 per IP per hour |
| OTP verify | 5 tries per code (api/03) |
| Public search | 20 per IP per hour; a human check after 5 |
| Free reports | 5 per account per day |
| Garage sync | 60 per device per hour |

- **Human check: Cloudflare Turnstile**, free and invisible to most people, required on OTP request from the website and on search after a few tries.
- **Security headers and CORS:** helmet; CORS allowlist of our own domains only; request body limit 1 MB (photos never go through the API).
- **Blocked IPs and phones** list in Redis, editable by ops later.

## Scope
**In:**
- Throttler setup with Redis, per-route limits, Turnstile verification helper
- helmet, CORS allowlist, body size limits
- 429 responses in the standard error format with `retryAfter`

**Out (later items):**
- Admin screen for blocked lists (add to admin later if needed)

## Steps
1. Throttler module with a Redis store and named limits.
2. Turnstile guard used by OTP request (web) and search.
3. helmet, CORS, body limits in the app bootstrap.
4. Tests: limits trigger at the right count and reset; requests from the mobile app are not asked for Turnstile.

## Files and folders touched
- `apps/api/src/common/throttle/*` (limits, Redis limiter, guard, Turnstile), `apps/api/src/app.ts` (helmet, trust proxy), `app.module.ts`, `config.ts`, `errors/exception.filter.ts`, `auth/auth.controller.ts`, `sync/sync.controller.ts`, `.env.example`; tests `apps/api/test/rate-limits.test.ts`, `config.test.ts`, and the harness

## Done when
- [x] The 4th OTP request for one phone within 15 minutes is refused, and no message is sent
- [x] Search without a valid Turnstile token after 5 tries is refused
- [x] Limits still apply with two API instances running

### Decided while building (Dec 6, 2026)
- **Our own Redis limiter instead of @nestjs/throttler:** its Redis store is a separate package, and a fixed-window counter in one Lua call (INCR, plus EXPIRE on the first hit) does the job. It uses the API's existing Redis connection and key prefix, so every instance shares the counts; a test runs two API instances against one Redis. If Redis is down, the limits are skipped (logged) rather than taking the API down.
- **All limits are named in `common/throttle/limits.ts`** and applied with `@RateLimit('name')`; a global guard runs after the access guard (so it knows the account). In use now: `otpRequestIp` (10 per IP per hour) on `POST /auth/otp/request` and `sync` (60 per account per hour) on `POST /sync/push`. `search` (20 per IP per hour, human check after 5) and `freeReports` (5 per account per day) are ready for api/15 and api/16. The per-phone OTP limit (3 per 15 minutes, refused before anything is sent) was already in OtpService from api/03.
- **Per device → per account:** a sign-in carries no device id, so the sync limit counts the account.
- **429** is `RATE_LIMITED` with `details.retryAfterSeconds` (the name api/03 already used) and a `Retry-After` header.
- **Turnstile:** the token goes in the `x-turnstile-token` header and is checked with Cloudflare's siteverify. Required on OTP requests with `audience: web` and on search past the 5th try; the garage app and admin panel never send one. A failed check is 403 `FORBIDDEN` with `details.reason: 'human_check'`, so the website knows to show the widget. `TURNSTILE_SECRET_KEY` is required in production; without it (dev, tests) any non-empty token passes, a missing one never does.
- **Blocked lists:** Redis sets `blocked:ips` (checked on every request) and `blocked:phones` (checked on OTP requests), edited by hand until an admin screen exists.
- **Client IP:** `TRUST_PROXY_HOPS` (0 locally) sets Express's `trust proxy`, so `req.ip` is the caller behind Cloudflare and the load balancer.
- **helmet** with its defaults except the content security policy (a JSON API; the docs page needs inline scripts). CORS was already an allowlist (admin/03, admin/06), and the 1 MB JSON body limit already existed; an oversized body is now a 413 in the standard error format (it used to fall through to a 500).
- **Tests:** the harness signs every test user in from its own forwarded IP and sends a Turnstile token, so the per-IP limit only shows up in `rate-limits.test.ts`.

## Open questions
- Limits are guesses; review them after a month of real traffic.
