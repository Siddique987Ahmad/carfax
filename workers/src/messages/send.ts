import { createHash, randomBytes } from 'node:crypto';
import { type Db, schema, withSystem } from '@carfax/db';
import type { Locale } from '@carfax/i18n';
import {
  billMessage,
  type Messenger,
  MessagingError,
  type OutgoingMessage,
} from '@carfax/messaging';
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
    await withSystem(db, (tx) =>
      tx
        .update(schema.messages)
        .set({ status: 'failed', errorCode, channel, statusAt: new Date() })
        .where(and(eq(schema.messages.id, messageId), eq(schema.messages.status, 'queued'))),
    );
    return { status: 'failed' as const, errorCode };
  };

  // Reminders are built here too, in workers/05.
  if (message.kind !== 'bill') return fail('unsupported_kind');
  const outgoing = await buildBill(db, message, opts.publicWebUrl);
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
