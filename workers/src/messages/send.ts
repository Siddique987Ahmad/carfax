import { createHash, randomBytes } from 'node:crypto';
import { type Db, phoneHash, schema, withSystem } from '@carfax/db';
import { type Locale, t } from '@carfax/i18n';
import {
  billMessage,
  reminderMessage,
  reportReadyMessage,
  disputeResultMessage,
  type Messenger,
  MessagingError,
  type OutgoingMessage,
} from '@carfax/messaging';
import type { WorkType } from '@carfax/shared';
import { reportPageUrl } from '../reports/deliver';
import { and, eq, isNull, sql } from 'drizzle-orm';

/** Bill links keep working for a year (api/12, BILL_LINK_DAYS). */
const BILL_LINK_DAYS = 365;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export type SendResult =
  | { status: 'sent'; channel: 'whatsapp' | 'sms' }
  | { status: 'failed'; errorCode: string }
  | { status: 'skipped'; reason: 'not_found' | 'not_queued' };

type Message = typeof schema.messages.$inferSelect;

/**
 * Builds a queued bill (workers/04): a new bill page link for the job, the WhatsApp template and
 * the SMS text. The customer's phone comes from the customer record, never from the log.
 */
async function buildBill(
  db: Db,
  message: Message,
  publicWebUrl: string,
): Promise<OutgoingMessage | string> {
  return withSystem(db, async (tx) => {
    const [row] = (
      await tx.execute(sql`
        select j.service_date::text as "date", coalesce(j.total_pkr, (
            select coalesce(sum(coalesce(i.part_price_pkr, 0) + coalesce(i.labour_price_pkr, 0)), 0)::int
            from job_items i where i.job_id = j.id and i.deleted_at is null)) as "totalPkr",
          j.reg_no as "plate", g.name as "garage", c.make, c.model, cu.phone
        from jobs j join garages g on g.id = j.garage_id join cars c on c.id = j.car_id
          left join customers cu on cu.id = j.customer_id and cu.deleted_at is null
        where j.id = ${message.jobId}`)
    ).rows as {
      date: string;
      totalPkr: number;
      plate: string | null;
      garage: string;
      make: string | null;
      model: string | null;
      phone: string | null;
    }[];
    if (!row) return 'job_not_found';
    if (!row.phone) return 'no_customer_phone';
    if (!message.requestedBy) return 'no_requester';
    // Only the hash is stored (api/12); the link exists only in the message itself.
    const token = randomBytes(24).toString('base64url');
    const [send] = await tx
      .insert(schema.billSends)
      .values({
        jobId: message.jobId!,
        garageId: message.garageId!,
        sentBy: message.requestedBy,
        method: 'cloud_api',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + BILL_LINK_DAYS * 86_400_000),
      })
      .returning({ id: schema.billSends.id });
    await tx
      .update(schema.messages)
      .set({ billSendId: send!.id })
      .where(eq(schema.messages.id, message.id));
    return billMessage(
      row.phone,
      {
        garage: row.garage,
        car: [row.make, row.model].filter(Boolean).join(' ') || '—',
        plate: row.plate ?? '—',
        date: row.date,
        totalPkr: Number(row.totalPkr),
        link: `${publicWebUrl}/b/${token}`,
      },
      message.locale as Locale,
    );
  });
}

/**
 * Builds a queued service reminder (workers/05). The customer may have replied STOP since it was
 * queued, or been deleted: then it isn't sent.
 */
async function buildReminder(db: Db, message: Message): Promise<OutgoingMessage | string> {
  if (!message.reminderId) return 'reminder_not_found';
  const [row] = await withSystem(
    db,
    async (tx) =>
      (
        await tx.execute(sql`
          select r.kind, r.due_date::text as "date", g.name as "garage", c.make, c.model,
            reg.reg_no as "plate", cu.phone,
            exists (select 1 from message_opt_outs o where o.phone_hash = ${phoneHash(sql`cu.phone`)}) as "optedOut"
          from reminders r join garages g on g.id = r.garage_id join cars c on c.id = r.car_id
            left join customers cu on cu.id = r.customer_id and cu.deleted_at is null
            left join car_registrations reg on reg.car_id = r.car_id and reg.valid_to is null
          where r.id = ${message.reminderId} and r.deleted_at is null`)
      ).rows as {
        kind: string;
        date: string;
        garage: string;
        make: string | null;
        model: string | null;
        plate: string | null;
        phone: string | null;
        optedOut: boolean;
      }[],
  );
  if (!row) return 'reminder_not_found';
  if (!row.phone) return 'no_customer_phone';
  if (row.optedOut) return 'opted_out';
  const locale = message.locale as Locale;
  return reminderMessage(
    row.phone,
    {
      garage: row.garage,
      car: [row.make, row.model].filter(Boolean).join(' ') || '—',
      plate: row.plate ?? '—',
      work: t(locale, `workTypes.${row.kind as WorkType}`),
      date: row.date,
    },
    locale,
  );
}

/** "Your report is ready" to the buyer (workers/07): the phone they gave with the order. */
async function buildReportReady(
  db: Db,
  message: Message,
  publicWebUrl: string,
): Promise<OutgoingMessage | string> {
  if (!message.reportOrderId) return 'order_not_found';
  const [order] = await withSystem(db, (tx) =>
    tx
      .select({
        buyerPhone: schema.reportOrders.buyerPhone,
        snapshot: schema.reportOrders.reportSnapshot,
      })
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, message.reportOrderId!)),
  );
  if (!order?.snapshot) return 'order_not_found';
  if (!order.buyerPhone) return 'no_buyer_phone';
  const { car } = order.snapshot;
  return reportReadyMessage(
    order.buyerPhone,
    {
      car: [car.make, car.model].filter(Boolean).join(' ') || '—',
      plate: car.regNo ?? '—',
      link: reportPageUrl(publicWebUrl, message.reportOrderId),
    },
    message.locale as Locale,
  );
}

/** The result of an owner's dispute (admin/19), to the owner's phone. */
async function buildDisputeResult(db: Db, message: Message): Promise<OutgoingMessage | string> {
  if (!message.disputeId) return 'dispute_not_found';
  const [row] = (
    await withSystem(db, (tx) =>
      tx.execute(sql`
        select d.status, d.resolution_note, u.phone, c.make, c.model,
          (select reg_no from car_registrations r where r.car_id = c.id
            order by r.valid_to desc nulls first limit 1) as reg_no
        from disputes d join users u on u.id = d.user_id join cars c on c.id = d.car_id
        where d.id = ${message.disputeId}`),
    )
  ).rows as {
    status: string;
    resolution_note: string | null;
    phone: string;
    make: string | null;
    model: string | null;
    reg_no: string | null;
  }[];
  if (!row || row.status === 'open') return 'dispute_not_found';
  return disputeResultMessage(
    row.phone,
    {
      car: [row.make, row.model].filter(Boolean).join(' ') || '—',
      plate: row.reg_no ?? '—',
      fixed: row.status === 'fixed',
      note: row.resolution_note ?? '',
    },
    message.locale as Locale,
  );
}

/**
 * Sends one queued message from the `messages` table (the outbox, workers/04): WhatsApp first,
 * then SMS; an SMS fallback (a row with `fallback_for_id`) goes by SMS only. Safe to run twice:
 * only a `queued` row is sent. A retryable failure is thrown so the queue tries again, unless this
 * is the last try; then, like any final failure, it's recorded on the row.
 */
export async function sendQueuedMessage(
  db: Db,
  messenger: Messenger,
  messageId: string,
  opts: { publicWebUrl: string; lastTry: boolean },
): Promise<SendResult> {
  const [message] = await withSystem(db, (tx) =>
    tx.select().from(schema.messages).where(eq(schema.messages.id, messageId)),
  );
  if (!message) return { status: 'skipped', reason: 'not_found' };
  if (message.status !== 'queued') return { status: 'skipped', reason: 'not_queued' };

  const fail = async (errorCode: string, channel: 'whatsapp' | 'sms' | null = null) => {
    await withSystem(db, async (tx) => {
      await tx
        .update(schema.messages)
        .set({ status: 'failed', errorCode, channel, statusAt: new Date() })
        .where(and(eq(schema.messages.id, messageId), eq(schema.messages.status, 'queued')));
      // A reminder that couldn't go out isn't counted in the return rate (workers/05).
      if (message.reminderId)
        await tx
          .update(schema.reminders)
          .set({ status: 'failed' })
          .where(
            and(eq(schema.reminders.id, message.reminderId), eq(schema.reminders.status, 'sent')),
          );
    });
    return { status: 'failed' as const, errorCode };
  };

  const outgoing =
    message.kind === 'bill'
      ? await buildBill(db, message, opts.publicWebUrl)
      : message.kind === 'reminder'
        ? await buildReminder(db, message)
        : message.kind === 'report'
          ? await buildReportReady(db, message, opts.publicWebUrl)
          : message.kind === 'dispute_result'
            ? await buildDisputeResult(db, message)
            : 'unsupported_kind';
  if (typeof outgoing === 'string') return fail(outgoing);

  let outcome;
  try {
    outcome = await messenger.send(outgoing, message.fallbackForId ? ['sms'] : undefined);
  } catch (error) {
    if (!(error instanceof MessagingError)) throw error;
    if (error.retryable && !opts.lastTry) throw error;
    return fail(error.code, error.channel);
  }

  await withSystem(db, async (tx) => {
    // WhatsApp refused it and SMS worked: log the WhatsApp attempt, and this row as its fallback.
    const refused = outcome.failures.at(-1);
    let fallbackForId = message.fallbackForId;
    if (refused && !fallbackForId) {
      const [attempt] = await tx
        .insert(schema.messages)
        .values({
          kind: message.kind,
          status: 'failed',
          channel: refused.channel,
          errorCode: refused.code,
          garageId: message.garageId,
          jobId: message.jobId,
          customerId: message.customerId,
          requestedBy: message.requestedBy,
          reminderId: message.reminderId,
          reportOrderId: message.reportOrderId,
          disputeId: message.disputeId,
          userId: message.userId,
          locale: message.locale,
          statusAt: new Date(),
        })
        .returning({ id: schema.messages.id });
      fallbackForId = attempt!.id;
    }
    await tx
      .update(schema.messages)
      .set({
        status: 'sent',
        channel: outcome.sent.channel,
        provider: outcome.sent.provider,
        providerMessageId: outcome.sent.providerMessageId,
        costEstimatePkr: outcome.sent.costEstimatePkr,
        fallbackForId,
        statusAt: new Date(),
      })
      .where(and(eq(schema.messages.id, messageId), eq(schema.messages.status, 'queued')));
  });
  return { status: 'sent', channel: outcome.sent.channel };
}

/** Messages still `queued` 5 minutes after they were created (their queue entry was lost). */
export async function messagesToSweep(db: Db, limit = 200): Promise<string[]> {
  return withSystem(db, async (tx) =>
    (
      await tx
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.status, 'queued'),
            sql`${schema.messages.createdAt} < now() - interval '5 minutes'`,
            isNull(schema.messages.providerMessageId),
          ),
        )
        .orderBy(schema.messages.createdAt)
        .limit(limit)
    ).map((r) => r.id),
  );
}
