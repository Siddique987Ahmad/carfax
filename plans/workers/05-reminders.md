# workers/05 — Service reminders and return tracking

Status: in progress (code done Dec 5, 2026; auto-send waits for Meta's template approval, setup/02) · Phase: pilot · Depends on: workers/04

## Goal
Customers get a WhatsApp reminder when their next service is due, and we measure whether they came back, since that's the main reason garages keep using the app.

## Decisions
- **From workers/04:** send reminders through the `messages` outbox: insert a `queued` row with `kind: 'reminder'` and queue `messages` / `send { messageId }`; add the reminder case to `sendQueuedMessage` (`workers/src/messages/send.ts`, today it marks other kinds `unsupported_kind`), a `reminderMessage` template in `@carfax/messaging`, and the template to submit to Meta. The SMS fallback, webhook statuses, costs and sweeper then work as for bills.
- **From api/13:** reminders are already created, cancelled and marked `returned` in the sync push (not at approval, as written below); this item adds **auto-send** (the per-garage setting, quiet hours 10:00–19:00, STOP opt-out) on top, through workers/04's Cloud API. Reuse `reminder.*` texts from `@carfax/i18n` and `REMINDER_RETURN_WINDOW_DAYS`.
- **A reminder is scheduled when a job is approved,** based on its work type: oil change after 90 days by default, other types per a table in shared code. The garage can change the date or turn it off on the job card.
- **Two modes, chosen per garage** (the tech doc's "send now or auto-send"):
  - **manual (one tap), the only mode in the pilot** (decided Nov 26, 2026): shown in the garage app's reminder list; the owner taps to send through `wa.me`
  - **auto:** sent by the platform, switched on once the WhatsApp Cloud API is approved
- **Send only between 10:00 and 19:00 Pakistan time.**
- **Customers can opt out** by replying STOP; opted-out numbers get nothing more.
- **"Came back" means** the same car has a job at the same garage within 30 days after the reminder. This feeds the product metric on the dashboard (admin/16).

### Decided while building (Dec 5, 2026)
- **No new due-date table:** `REMINDER_RULES` in `packages/shared/src/reminders.ts` (api/13) already is it (oil change 90 days, tuning 180), and reminders are already created in the sync push with the mechanic's date winning. This item added only what api/13 left out.
- **Per-garage mode:** `garages.reminder_send_method`, `wa_me` (default, the pilot's one tap) or `cloud_api` (auto), like `bill_send_method`; ops switches it (`REMINDER_SEND_METHODS`). Migration 0016.
- **Auto-send** (`workers/src/reminders/run.ts`, `queueDueReminders`): schedule `send-due-reminders` every 15 minutes from 10:00 to 18:45 Pakistan time, and the code checks the window again (`REMINDER_SEND_HOURS`), so a late run never sends at night. It takes reminders of active `cloud_api` garages due today or up to 30 days overdue (`REMINDER_MAX_OVERDUE_DAYS`; older ones are stale), whose customer has a phone and hasn't opted out. In one statement each is marked `sent` and gets a `queued` `messages` row (`kind: 'reminder'`, new `messages.reminder_id`), with `for update skip locked`, so each goes out once. The messages worker builds the `carfax_service_reminder` template (car, plate, work, date, garage) with SMS fallback, both saying "Reply STOP". If it finally fails (or the customer opted out meanwhile: `opted_out`), the reminder becomes `failed` and doesn't count in the return rate.
- **Language:** customers have no language setting, so auto reminders are in Urdu (`AUTO_REMINDER_LOCALE`). Add a customer language later if garages ask.
- **Opt-out:** `message_opt_outs` keeps only the SHA-256 of the number (`phoneHash` in `@carfax/db` computes the same in SQL), so the list holds no numbers and any garage can check its customers against it. The WhatsApp webhook reads incoming text and button replies (`parseIncomingReplies`): STOP, UNSUBSCRIBE, بند, روکیں (trailing punctuation ignored, any case) opt out; START, شروع opt back in; anything else is ignored. Opting out applies to every garage. Manual mode respects it too: `GET /v1/reminders/due` has `optedOut`, and the one-tap send answers 409 `CUSTOMER_OPTED_OUT`. (A STOP sent to the garage's own WhatsApp never reaches us; that's between them.)
- **Outcome:** `reminders.outcome`, `returned` or `not_returned`. The sync push sets `returned` along with `returned_job_id` (api/13), even late. The daily `reminder-returns` job (03:30) marks sent reminders `not_returned` once `due_date + 30 days` has passed without a visit. Return rate per garage: `count(outcome = 'returned') / count(outcome is not null)` from `reminders`, for admin/16.
- **Template to submit to Meta:** `carfax_service_reminder` (UTILITY, body `messages.reminderTemplate`, 5 parameters, `en` and `ur`). Meta may classify it as MARKETING, which costs more per message; check its category once approved (setup/11).

## Scope
**In:**
- Reminder creation on approval, with due date
- Daily scheduled job that sends auto reminders due that day through workers/04. Built in the pilot, but no garage uses it until Meta approval
- Opt-out handling from the WhatsApp webhook
- Return check that marks each reminder `returned` or `not_returned`
- `GET /reminders/due` data for manual mode (api)

**Out (later items):**
- The garage app's reminder screen (garage-app/20)

## Steps
1. Add the due-date table per work type.
2. Create reminders when jobs are approved.
3. Write the daily send job with the time window.
4. Add opt-out handling.
5. Write the return check (runs daily).

## Files and folders touched
- `workers/src/reminders/*`, `packages/shared/src/constants/service-intervals.ts`, `packages/db` (reminders table, opt-outs)

## Done when
- [x] An oil change creates a reminder 90 days later (api/13, at sync push)
- [x] Auto reminders go out only in the daytime window, once each (`workers/test/reminders.test.ts`)
- [x] A customer who replies STOP gets no more reminders (`apps/api/test/messaging.test.ts`, `reminders.test.ts`)
- [x] Return rate per garage can be read from the database (`reminders.outcome`)
- [ ] Meta approves `carfax_service_reminder`, and a pilot garage is switched to `cloud_api` on staging

## Open questions
- ~~Default mode for pilot garages~~: manual (`wa_me`), decided Nov 26, 2026; auto per garage once Meta approves.
