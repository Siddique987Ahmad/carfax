import { MESSAGE_CHANNELS, MESSAGE_KINDS } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './columns';
import { customers, garages } from './garages';
import { billSends, jobs, reminders } from './jobs';
import { reportOrders } from './reports';
import { disputes } from './disputes';
import { garageScope } from './rls';
import { users } from './users';

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const messageStatus = pgEnum('message_status', [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
]);

/**
 * Every WhatsApp or SMS message the platform sends (workers/04): what it was for, how it went out,
 * its delivery status from the WhatsApp webhook, and its estimated cost (setup/11). The phone
 * number is never copied here: it comes from the customer or the user. A bill is `queued` here
 * first (the outbox) and the messages worker sends it.
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** 'login_code', 'bill', 'reminder', 'report', 'dispute_result' (MESSAGE_KINDS in @carfax/shared). */
    kind: text().notNull(),
    status: messageStatus().notNull().default('queued'),
    /** 'whatsapp' or 'sms': the channel it went out on (or the last one tried, if it failed). */
    channel: text(),
    /** e.g. 'whatsapp_cloud', 'sms_http', 'console', 'memory'. */
    provider: text(),
    /** The provider's id, e.g. WhatsApp's wamid, to match delivery webhooks. */
    providerMessageId: text().unique('messages_provider_message_id_unique'),
    /** Why it failed, e.g. 'whatsapp_131026' (not on WhatsApp). */
    errorCode: text(),
    /** Null for login codes, which belong to no garage (only system scope can read them). */
    garageId: uuid().references(() => garages.id),
    jobId: uuid(),
    customerId: uuid(),
    /** The user a login code went to, when they already have an account. */
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** Who asked for it, e.g. the garage member who tapped "send bill". */
    requestedBy: uuid().references(() => users.id),
    billSendId: uuid().references(() => billSends.id),
    /** The service reminder this message sends (workers/05). */
    reminderId: uuid().references(() => reminders.id),
    /** The report order whose link this message sends (workers/07). */
    reportOrderId: uuid().references(() => reportOrders.id),
    /** The owner dispute whose result this message sends (admin/19). */
    disputeId: uuid().references(() => disputes.id),
    /** The WhatsApp message this SMS replaced, when WhatsApp couldn't deliver it. */
    fallbackForId: uuid().references((): AnyPgColumn => messages.id),
    locale: text().notNull().default('en'),
    costEstimatePkr: numeric({ precision: 10, scale: 2, mode: 'number' }).notNull().default(0),
    /** When the current status was reached (from the provider's timestamp when known). */
    statusAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'messages_job_same_garage_fk',
      columns: [t.jobId, t.garageId],
      foreignColumns: [jobs.id, jobs.garageId],
    }),
    foreignKey({
      name: 'messages_customer_same_garage_fk',
      columns: [t.customerId, t.garageId],
      foreignColumns: [customers.id, customers.garageId],
    }),
    check('messages_kind', sql`${t.kind} IN (${list(MESSAGE_KINDS)})`),
    check('messages_channel', sql`${t.channel} IN (${list(MESSAGE_CHANNELS)})`),
    check('messages_locale', sql`${t.locale} IN ('en', 'ur')`),
    check(
      'messages_sent_has_provider',
      sql`${t.status} IN ('queued', 'failed') OR (${t.channel} IS NOT NULL AND ${t.provider} IS NOT NULL)`,
    ),
    check('messages_error_code_format', sql`${t.errorCode} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('messages_cost_not_negative', sql`${t.costEstimatePkr} >= 0`),
    index().on(t.garageId, t.createdAt),
    index().on(t.kind, t.createdAt),
    index().on(t.jobId),
    index().on(t.reminderId),
    // At most one SMS fallback per message, even when the webhook is delivered twice.
    uniqueIndex('messages_one_fallback').on(t.fallbackForId),
    // The messages sweeper: bills still queued (workers/04).
    index('messages_queued')
      .on(t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    pgPolicy('messages_garage_isolation', {
      for: 'all',
      using: garageScope(t.garageId),
      withCheck: garageScope(t.garageId),
    }),
  ],
);

/**
 * Customers who replied STOP to the platform's WhatsApp number (workers/05): they get no more
 * reminders, from any garage. Only a SHA-256 of the phone is kept, so the list itself holds no
 * numbers, and a garage can check its own customers against it (`phoneHash` in @carfax/db).
 */
export const messageOptOuts = pgTable(
  'message_opt_outs',
  {
    /** hex SHA-256 of '+923XXXXXXXXX'. */
    phoneHash: text().primaryKey(),
    createdAt: createdAt(),
  },
  (t) => [check('message_opt_outs_hash_format', sql`${t.phoneHash} ~ '^[0-9a-f]{64}$'`)],
);
