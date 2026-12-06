import { PAYMENT_PROVIDERS, PAYMENT_STATUSES } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './columns';
import { reportOrders } from './reports';

export const paymentProvider = pgEnum('payment_provider', PAYMENT_PROVIDERS);
export const paymentStatus = pgEnum('payment_status', PAYMENT_STATUSES);

/**
 * One attempt to pay for a report order (api/18). An order can have several (a declined card,
 * then JazzCash); at most one is `paid`. `merchantRef` is ours, sent to the provider; the
 * provider's own transaction id is `providerRef`, unique so a repeated callback can't pay twice.
 */
export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => reportOrders.id),
    provider: paymentProvider().notNull(),
    /** Our reference for this attempt (JazzCash pp_TxnRefNo, Easypaisa orderRefNum): 20 characters at most. */
    merchantRef: text().notNull().unique('payments_merchant_ref_unique'),
    providerRef: text().unique('payments_provider_ref_unique'),
    amountPkr: integer().notNull(),
    status: paymentStatus().notNull().default('initiated'),
    /** The provider's code and message when it failed. */
    failureReason: text(),
    /** What the provider last told us (callback or status check), for support. No card data. */
    providerResponse: jsonb().$type<Record<string, unknown>>(),
    paidAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('payments_amount_positive', sql`${t.amountPkr} > 0`),
    check('payments_paid_has_time', sql`(${t.status} = 'paid') = (${t.paidAt} IS NOT NULL)`),
    index().on(t.orderId),
    index().on(t.status, t.createdAt),
    pgPolicy('payments_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);
