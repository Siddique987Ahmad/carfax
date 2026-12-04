import { type Db, phoneHash, withSystem } from '@carfax/db';
import type { Locale } from '@carfax/i18n';
import {
  REMINDER_MAX_OVERDUE_DAYS,
  REMINDER_RETURN_WINDOW_DAYS,
  REMINDER_SEND_HOURS,
} from '@carfax/shared';
import { sql } from 'drizzle-orm';

/** Pakistan has no daylight saving time: always UTC+5. */
const PKT_OFFSET_HOURS = 5;
/** Customers have no language setting yet; most read Urdu (product doc). */
export const AUTO_REMINDER_LOCALE: Locale = 'ur';

/** Whether `now` is inside the daytime sending window, Pakistan time (10:00 until 19:00). */
export function inSendingHours(now: Date): boolean {
  const hour = (now.getUTCHours() + PKT_OFFSET_HOURS) % 24;
  return hour >= REMINDER_SEND_HOURS.from && hour < REMINDER_SEND_HOURS.until;
}

const pkToday = (now: Date) =>
  sql`(${now.toISOString()}::timestamptz at time zone 'Asia/Karachi')::date`;

/**
 * Auto reminders (workers/05): for garages on `cloud_api` (and active), reminders due today or
 * up to 30 days overdue are marked `sent` and get a queued message in the outbox, in one
 * transaction, so each goes out once even if this runs twice at the same time. Customers without
 * a phone, and numbers that replied STOP, are left alone. Returns the messages to queue.
 */
export async function queueDueReminders(
  db: Db,
  now = new Date(),
  limit = 500,
): Promise<{ messageIds: string[]; outsideHours: boolean }> {
  if (!inSendingHours(now)) return { messageIds: [], outsideHours: true };
  const today = pkToday(now);
  const rows = await withSystem(
    db,
    async (tx) =>
      (
        await tx.execute(sql`
          with due as (
            select r.id from reminders r
              join garages g on g.id = r.garage_id
              join customers c on c.id = r.customer_id
            where r.status = 'scheduled' and r.deleted_at is null
              and g.reminder_send_method = 'cloud_api' and g.status = 'active'
              and c.deleted_at is null and c.phone is not null
              and r.due_date <= ${today}
              and r.due_date >= ${today} - ${REMINDER_MAX_OVERDUE_DAYS}::int
              and not exists (
                select 1 from message_opt_outs o where o.phone_hash = ${phoneHash(sql`c.phone`)})
            order by r.due_date, r.id
            limit ${limit}
            for update of r skip locked
          ), marked as (
            update reminders r set status = 'sent', sent_at = ${now.toISOString()}::timestamptz
            from due where r.id = due.id
            returning r.id, r.garage_id, r.customer_id
          )
          insert into messages (kind, garage_id, customer_id, reminder_id, locale)
          select 'reminder', garage_id, customer_id, id, ${AUTO_REMINDER_LOCALE} from marked
          returning id`)
      ).rows as { id: string }[],
  );
  return { messageIds: rows.map((r) => r.id), outsideHours: false };
}

/**
 * The daily return check (workers/05): a sent reminder whose car hasn't come back by 30 days after
 * the due date is `not_returned`. ('returned' is set by the sync push when the car comes back,
 * api/13, even after this, if the visit was in the window but synced late.)
 */
export async function markNotReturned(db: Db, now = new Date()): Promise<number> {
  const result = await withSystem(db, (tx) =>
    tx.execute(sql`
      update reminders set outcome = 'not_returned'
      where status = 'sent' and outcome is null and returned_job_id is null and deleted_at is null
        and due_date + ${REMINDER_RETURN_WINDOW_DAYS}::int < ${pkToday(now)}`),
  );
  return result.rowCount ?? 0;
}
