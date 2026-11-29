# workers/04 — Messaging: WhatsApp, SMS and bills

Status: in progress (code done Nov 28, 2026; waiting for the Meta and SMS accounts, setup/02) · Phase: pre-pilot (OTPs live by week 9) · Depends on: workers/01, setup/02

## Goal
One messaging service sends OTPs from day one, and later bills and reminders, by WhatsApp with SMS as the fallback. It records every message with its cost.

**Pilot decision (Nov 26, 2026):** bills and reminders go out with one tap from the garage's own WhatsApp (`wa.me`, api/12 and api/13). This service sends only **OTPs** in the pilot, which have to be automatic. Bills and reminders switch to it once Meta approves the account.

## Decisions
- **Bills (from api/12):** add the per-garage send method with the Cloud API; `bill_sends.method` already allows `cloud_api`, and `BillsService.billText()` builds the message.
- **The API already sends login codes through a `MessageSender` interface** (api/03: `apps/api/src/messaging/messaging.module.ts`, with `console` and `memory` providers). Build `packages/messaging` with the WhatsApp and SMS providers behind the same `sendLoginCode(phone, code)` shape, then switch the API's module to it; production already refuses `console` and `memory`.
- **A shared `packages/messaging`,** used by:
  - the API for OTPs, sent straight away because the user is waiting
  - the workers for bills and reminders, sent through the `messages` queue
- **WhatsApp Business Cloud API first, SMS fallback** when WhatsApp fails or the number isn't on WhatsApp.
- **Templates need Meta's approval:** an authentication template for OTPs, and utility templates for the bill and the reminder, in Urdu and English. Submit them as soon as Meta verification is done.
- **The pilot bill is a text message** listing the work items and the total in rupees. A PDF or link bill comes later, so the pilot doesn't depend on the public site.
- **Message log:** each message records its kind, the related job or customer, provider, status from delivery webhooks, and estimated cost. The phone number isn't copied into the log; it's taken from the customer record.
- **Locally, messages are printed to the console** (setup/03).

### Decided while building (Nov 28, 2026)
- **`packages/messaging`** (`@carfax/messaging`): `WhatsAppCloudProvider` (Graph API, version from `WHATSAPP_API_VERSION`, default `v26.0`), `HttpSmsProvider`, `ConsoleProvider`, `MemoryProvider` (tests), and `Messenger`, which tries WhatsApp then SMS. Templates and SMS texts (`loginCodeMessage`, `billMessage`), cost estimates, and the webhook's signature check and status parser. Both apps read the same settings (`messagingEnv`, `createMessaging`): `MESSAGING_PROVIDER` = `console` | `memory` | `live`, `WHATSAPP_*`, `SMS_*`. Production requires `live`.
- **The SMS gateway is still to be chosen** (asked Nov 28, 2026: decide later). `HttpSmsProvider` is a configurable HTTP adapter: `SMS_URL` (and optional `SMS_BODY` for a form POST) with placeholders `{to}`, `{to_local}`, `{to_e164}`, `{text}`, `{apiKey}`, `{sender}`, plus `SMS_SUCCESS_PATTERN` and `SMS_ID_PATTERN` for gateways that answer 200 on failure. Errors never contain the URL, key, number or text. Give the chosen gateway its own adapter if it needs more (e.g. delivery reports).
- **Fallback happens in two places**, because WhatsApp can report "not on WhatsApp" (131026) in the send response or only later by webhook (Meta's docs say either, or both):
  - a send refused straight away goes by SMS in the same request (login code) or job (bill);
  - a later `failed` webhook sends it again by SMS, once (unique `messages.fallback_for_id`): a login code gets a **new** code by SMS at once (the plain code is never stored; the phone, audience and language are kept in Redis for 10 minutes under the wamid), a bill gets a queued SMS-only copy.
- **The garage app can ask for SMS:** `POST /v1/auth/otp/request` takes `channel: 'sms'` ("Send by SMS instead") and `language` (`en` | `ur`). If no channel works, it answers 503 `SERVICE_UNAVAILABLE`.
- **The `messages` table** (migration 0015) is the log and the outbox: `kind`, `status` (`queued` → `sent` → `delivered` → `read`, or `failed`), `channel`, `provider`, `provider_message_id` (wamid, unique), `error_code` (e.g. `whatsapp_131026`), `garage_id`/`job_id`/`customer_id` (same-garage keys), `user_id` (login codes), `requested_by`, `bill_send_id`, `fallback_for_id`, `locale`, `cost_estimate_pkr`, `status_at`. No phone numbers and no message text. Row-level security by garage: login codes (no garage) are visible only in system scope. A refused attempt is its own `failed` row, and the message that went out instead points to it.
- **The webhook** is `GET/POST /v1/webhooks/whatsapp` (left out of the OpenAPI docs): the GET echoes `hub.challenge` when `hub.verify_token` matches `WHATSAPP_VERIFY_TOKEN`; the POST checks `X-Hub-Signature-256` over the raw body with `WHATSAPP_APP_SECRET` (the API now keeps raw bodies, `rawBody: true`), and never moves a status backwards (Meta retries for days).
- **Bills through the Cloud API:** `garages.bill_send_method` (`wa_me` default, or `cloud_api`; ops switches it, admin later). For `cloud_api`, `POST /jobs/:id/send-bill` writes a `queued` bill row and returns `{ method: 'cloud_api', status: 'queued', messageId, sendsToday }`; the messages worker (`messages` / `send { messageId }`) makes a new `bill_sends` link (only its hash is stored), sends the `carfax_bill_ready` template, and falls back to SMS. The daily limit of 3 counts wa.me sends plus Cloud API requests (not their fallbacks). A template can't hold the item list (one line per parameter), so the Cloud API bill has the garage, car, plate, date, total and the link to the full bill page.
- **Templates to submit to Meta** (`WHATSAPP_TEMPLATES`, texts in `@carfax/i18n` `messages.*`), in `en` and `ur`: `carfax_login_code` (AUTHENTICATION, copy-code button) and `carfax_bill_ready` (UTILITY, body `messages.billTemplate`, 6 parameters).
- **Cost estimates are placeholders** (`COST_ESTIMATES_PKR`: Rs 2 per WhatsApp template, Rs 0.6 per SMS part; Urdu SMS parts are 70 characters). Replace them with Meta's rate card for Pakistan and the gateway's price once known (setup/11).
- **Sweeper:** `message-sweep` every minute queues messages still `queued` after 5 minutes.
- **Retries:** a retryable failure (rate limit, outage) is thrown so the queue retries; on the last try it's recorded as `failed`. Each try of a bill makes a fresh link, since the old token isn't kept.

## Scope
**In:**
- `packages/messaging` with WhatsApp, SMS and console providers behind one interface
- `messages` table and status updates from the WhatsApp webhook (endpoint in the API)
- Bill job, triggered by `POST /jobs/:id/send-bill` for garages switched to the Cloud API (after Meta approval; built and tested in the pilot, switched off)
- Template text in `packages/i18n`
- Cost estimate per message (feeds setup/11)

**Out (later items):**
- Reminders (workers/05)
- Report links to buyers (workers/07)

## Steps
1. Define the provider interface and the console provider.
2. Build the WhatsApp provider; submit templates.
3. Build the SMS provider and the fallback rule.
4. Add the `messages` table and the webhook handler.
5. Add the bill job.
6. Send real test messages on staging to Jazz, Zong, Telenor and Ufone numbers.

## Files and folders touched
- `packages/messaging/*`, `workers/src/messages/*`, `apps/api/src/modules/webhooks/whatsapp/*`, `packages/db` (migration)

## Done when
- [ ] An OTP arrives on WhatsApp, and by SMS for a number without WhatsApp. Built and tested with test providers and faked HTTP; **still to check with real accounts on staging** (step 6: Jazz, Zong, Telenor, Ufone)
- [ ] A bill arrives on the customer's WhatsApp in Urdu or English. Built and tested the same way; needs the approved `carfax_bill_ready` template (step 2)
- [x] Every message has a delivery status and a cost estimate in the log (estimates are placeholders until the prices are known)

## Open questions
- ~~Should bills go from the platform's WhatsApp number, or the garage's own number via a share link?~~ Both, per garage: `wa_me` in the pilot (decided Nov 26, 2026), `cloud_api` once Meta approves the bill template.
- Which SMS gateway (setup/02)? Then fill `SMS_*` and check delivery to all four networks.
