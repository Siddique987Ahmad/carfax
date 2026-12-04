import { createHash } from 'node:crypto';
import { schema } from '@carfax/db';
import { t } from '@carfax/i18n';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sendQueuedMessage } from '../src/messages/send';
import { inSendingHours, markNotReturned, queueDueReminders } from '../src/reminders/run';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

/** 12:00 in Pakistan (07:00 UTC) on Saturday 5 December 2026. */
const NOON = new Date('2026-12-05T07:00:00Z');
const OIL_CHANGE_UR = t('ur', 'workTypes.oil_change');
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const setMethod = (method: 'wa_me' | 'cloud_api') =>
  w.owner
    .update(schema.garages)
    .set({ reminderSendMethod: method })
    .where(eq(schema.garages.id, w.garageId));

let n = 0;
/** A scheduled oil change reminder for a new customer (with a phone, unless null). */
async function reminder(dueDate: string, opts: { phone?: string | null } = {}) {
  const phone =
    opts.phone === undefined ? `+92301${String(1_000_000 + ++n).slice(-7)}` : opts.phone;
  const [customer] = await w.owner
    .insert(schema.customers)
    .values({ garageId: w.garageId, name: 'Sana', phone })
    .returning();
  const carId = await w.car();
  const [row] = await w.owner
    .insert(schema.reminders)
    .values({
      garageId: w.garageId,
      carId,
      customerId: customer!.id,
      kind: 'oil_change',
      dueDate,
    })
    .returning();
  return { id: row!.id, carId, phone };
}
const reminderRow = async (id: string) =>
  (await w.owner.select().from(schema.reminders).where(eq(schema.reminders.id, id)))[0]!;
const messagesFor = (ids: string[]) =>
  w.owner.select().from(schema.messages).where(inArray(schema.messages.reminderId, ids));

/** Clears this garage's scheduled reminders from earlier tests, so each test sees only its own. */
beforeEach(async () => {
  await w.owner
    .update(schema.reminders)
    .set({ status: 'cancelled' })
    .where(
      and(eq(schema.reminders.garageId, w.garageId), eq(schema.reminders.status, 'scheduled')),
    );
  await setMethod('cloud_api');
});

describe('the daytime window', () => {
  it('is 10:00 until 19:00 Pakistan time', () => {
    expect(inSendingHours(new Date('2026-12-05T04:59:00Z'))).toBe(false); // 09:59
    expect(inSendingHours(new Date('2026-12-05T05:00:00Z'))).toBe(true); // 10:00
    expect(inSendingHours(new Date('2026-12-05T13:59:00Z'))).toBe(true); // 18:59
    expect(inSendingHours(new Date('2026-12-05T14:00:00Z'))).toBe(false); // 19:00
    expect(inSendingHours(new Date('2026-12-04T22:00:00Z'))).toBe(false); // 03:00
  });

  it('nothing is sent at night', async () => {
    const r = await reminder('2026-12-05');
    expect(await queueDueReminders(w.deps.db, new Date('2026-12-05T16:00:00Z'))).toEqual({
      messageIds: [],
      outsideHours: true,
    });
    expect((await reminderRow(r.id)).status).toBe('scheduled');
  });
});

describe('auto reminders', () => {
  it('due today or up to 30 days overdue are queued once each, in Urdu', async () => {
    const today = await reminder('2026-12-05');
    const overdue = await reminder('2026-11-05'); // 30 days
    const stale = await reminder('2026-11-04'); // 31 days: not any more
    const future = await reminder('2026-12-06');
    const { messageIds } = await queueDueReminders(w.deps.db, NOON);
    expect(messageIds).toHaveLength(2);
    const queued = await messagesFor([today.id, overdue.id, stale.id, future.id]);
    expect(queued.map((m) => m.reminderId).sort()).toEqual([today.id, overdue.id].sort());
    expect(queued[0]).toMatchObject({ kind: 'reminder', status: 'queued', locale: 'ur' });
    expect(await reminderRow(today.id)).toMatchObject({ status: 'sent', sentAt: NOON });
    expect((await reminderRow(stale.id)).status).toBe('scheduled');

    // The next run (every 15 minutes) finds nothing new.
    expect((await queueDueReminders(w.deps.db, NOON)).messageIds).toEqual([]);
  });

  it('a garage on one-tap sending (the pilot), a customer without a phone, or one who replied STOP get nothing', async () => {
    const noPhone = await reminder('2026-12-05', { phone: null });
    const stopped = await reminder('2026-12-05');
    await w.owner.insert(schema.messageOptOuts).values({ phoneHash: sha256(stopped.phone!) });
    expect((await queueDueReminders(w.deps.db, NOON)).messageIds).toEqual([]);

    await setMethod('wa_me');
    const manual = await reminder('2026-12-05');
    expect((await queueDueReminders(w.deps.db, NOON)).messageIds).toEqual([]);
    for (const r of [noPhone, stopped, manual])
      expect((await reminderRow(r.id)).status).toBe('scheduled');
  });

  it('goes out on WhatsApp with the reminder template, and STOP after queuing still stops it', async () => {
    const plate = await reminder('2026-12-05');
    const later = await reminder('2026-12-05');
    const [first, second] = (await queueDueReminders(w.deps.db, NOON)).messageIds;
    const send = (id: string) =>
      sendQueuedMessage(w.deps.db, w.deps.messenger, id, {
        publicWebUrl: 'https://carfax.test',
        lastTry: true,
      });
    const messages = await messagesFor([plate.id, later.id]);
    const firstFor = messages.find((m) => m.id === first)!.reminderId!;
    const [sendsTo, stopsFirst] = firstFor === plate.id ? [plate, later] : [later, plate];

    // That customer replies STOP before the worker gets to their message.
    await w.owner.insert(schema.messageOptOuts).values({ phoneHash: sha256(stopsFirst.phone!) });
    const results = [await send(first!), await send(second!)];
    expect(results).toContainEqual({ status: 'sent', channel: 'whatsapp' });
    expect(results).toContainEqual({ status: 'failed', errorCode: 'opted_out' });

    const [delivered] = w.memory.whatsapp.to(sendsTo.phone!);
    expect(delivered!.whatsapp).toMatchObject({ name: 'carfax_service_reminder', language: 'ur' });
    const params = (
      delivered!.whatsapp!.components[0] as { parameters: { text: string }[] }
    ).parameters.map((p) => p.text);
    expect(params).toEqual([
      'Toyota Corolla',
      expect.stringMatching(/^FLG\d{4}$/),
      OIL_CHANGE_UR,
      '2026-12-05',
      'Test Motors',
    ]);
    expect(w.memory.whatsapp.to(stopsFirst.phone!)).toEqual([]);
    // A reminder that never went out doesn't count in the return rate.
    expect((await reminderRow(stopsFirst.id)).status).toBe('failed');
    expect((await reminderRow(sendsTo.id)).status).toBe('sent');
  });
});

describe('the return check', () => {
  it('marks sent reminders whose 30-day window has passed as not returned, and the rate can be read', async () => {
    const make = async (due: string, returned: boolean) => {
      const r = await reminder(due);
      const returnedJobId = returned ? await w.job(r.carId, due, 60_000) : null;
      await w.owner
        .update(schema.reminders)
        .set({
          status: 'sent',
          sentAt: new Date(`${due}T06:00:00Z`),
          returnedJobId,
          outcome: returned ? 'returned' : null,
        })
        .where(eq(schema.reminders.id, r.id));
      return r.id;
    };
    const missed = await make('2026-10-01', false); // window ended 31 October
    const back = await make('2026-10-01', true);
    const open = await make('2026-11-20', false); // window still open until 20 December

    expect(await markNotReturned(w.deps.db, NOON)).toBeGreaterThanOrEqual(1);
    expect((await reminderRow(missed)).outcome).toBe('not_returned');
    expect((await reminderRow(back)).outcome).toBe('returned');
    expect((await reminderRow(open)).outcome).toBeNull();

    const [rate] = (
      await w.owner.execute(sql`
        select garage_id, count(*) filter (where outcome = 'returned')::int as returned,
          count(*) filter (where outcome is not null)::int as decided
        from reminders where garage_id = ${w.garageId} group by garage_id`)
    ).rows as { returned: number; decided: number }[];
    expect(rate).toMatchObject({ returned: 1, decided: 2 });
  });
});
