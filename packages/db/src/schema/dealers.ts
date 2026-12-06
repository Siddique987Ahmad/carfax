import { CREDIT_REASONS, DEALER_STATUSES } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './columns';
import { reportOrders } from './reports';
import { users } from './users';

export const dealerStatus = pgEnum('dealer_status', DEALER_STATUSES);
export const creditReason = pgEnum('credit_reason', CREDIT_REASONS);

const systemOnly = (name: string) =>
  pgPolicy(name, {
    for: 'all',
    using: sql`current_setting('app.scope', true) = 'system'`,
    withCheck: sql`current_setting('app.scope', true) = 'system'`,
  });

/**
 * A dealer on the monthly plan (db/12, admin/18), set up by hand by the team: plan name, report
 * credits a month and price. One account per user (the dealer signs in with their phone).
 */
export const dealerAccounts = pgTable(
  'dealer_accounts',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .unique('dealer_accounts_user_unique')
      .references(() => users.id),
    businessName: text().notNull(),
    planName: text().notNull(),
    monthlyCredits: integer().notNull(),
    pricePkr: integer().notNull(),
    /** The "verified history" badge on their listings (the web badge comes later). */
    verifiedBadge: boolean().notNull().default(false),
    status: dealerStatus().notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('dealer_accounts_credits_not_negative', sql`${t.monthlyCredits} >= 0`),
    check('dealer_accounts_price_not_negative', sql`${t.pricePkr} >= 0`),
    index().on(t.status),
    systemOnly('dealer_accounts_system_only'),
  ],
);

/**
 * Every change to a dealer's credits (db/12, admin/18): the balance is the sum of `change`
 * (view `dealer_balances`), so it can always be explained. Rows are never edited.
 */
export const dealerCreditLedger = pgTable(
  'dealer_credit_ledger',
  {
    id: uuid().primaryKey().defaultRandom(),
    dealerAccountId: uuid()
      .notNull()
      .references(() => dealerAccounts.id),
    change: integer().notNull(),
    reason: creditReason().notNull(),
    /** 'YYYY-MM' (Pakistan time) for `monthly` and `expire` rows. */
    period: varchar({ length: 7 }),
    /** The report a `use` or `refund` was for. */
    orderId: uuid().references(() => reportOrders.id),
    /** The team member, for a `grant`; null when the system made the row. */
    createdBy: uuid().references(() => users.id),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check('dealer_credit_ledger_change_not_zero', sql`${t.change} <> 0`),
    check('dealer_credit_ledger_period_format', sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check(
      'dealer_credit_ledger_period_needed',
      sql`(${t.reason} IN ('monthly', 'expire')) = (${t.period} IS NOT NULL)`,
    ),
    check(
      'dealer_credit_ledger_sign',
      sql`(${t.reason} IN ('use', 'expire') AND ${t.change} < 0) OR (${t.reason} IN ('grant', 'monthly', 'refund') AND ${t.change} > 0)`,
    ),
    check('dealer_credit_ledger_grant_note', sql`${t.reason} <> 'grant' OR ${t.note} IS NOT NULL`),
    index().on(t.dealerAccountId, t.createdAt),
    // A worker running twice adds (or expires) a month's credits once.
    uniqueIndex('dealer_credit_ledger_one_monthly')
      .on(t.dealerAccountId, t.period)
      .where(sql`${t.reason} = 'monthly'`),
    uniqueIndex('dealer_credit_ledger_one_expire')
      .on(t.dealerAccountId, t.period)
      .where(sql`${t.reason} = 'expire'`),
    // One credit per report order, and at most one refund of it (api/19).
    uniqueIndex('dealer_credit_ledger_one_use_per_order')
      .on(t.orderId)
      .where(sql`${t.reason} = 'use'`),
    uniqueIndex('dealer_credit_ledger_one_refund_per_order')
      .on(t.orderId)
      .where(sql`${t.reason} = 'refund'`),
    systemOnly('dealer_credit_ledger_system_only'),
  ],
);
