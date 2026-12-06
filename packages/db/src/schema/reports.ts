import { ORDER_STATUSES, type ReportSnapshot } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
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
  varchar,
} from 'drizzle-orm/pg-core';
import { cars } from './cars';
import { createdAt, updatedAt } from './columns';
import { users } from './users';

export const orderStatus = pgEnum('order_status', ORDER_STATUSES);

/**
 * A car history report someone ordered (db/11; built early, with workers/06). Reports are free at
 * first: `price_pkr = 0` and no payment. The report itself is a snapshot (`report_snapshot`,
 * ReportSnapshotSchema in @carfax/shared) built once by the workers and never changed: a
 * correction to the car means a new order, not a different report. No buyer account is needed:
 * `buyer_phone` is where the link goes. Payments, searches and dealer orders come with db/11 and
 * db/12.
 */
export const reportOrders = pgTable(
  'report_orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    carId: uuid()
      .notNull()
      .references(() => cars.id),
    buyerId: uuid().references(() => users.id),
    /** '+923XXXXXXXXX', for sending the report link. */
    buyerPhone: varchar({ length: 13 }),
    pricePkr: integer().notNull().default(0),
    /** The buyer's language on the site: the PDF and the "report ready" message use it. */
    locale: text().notNull().default('en'),
    status: orderStatus().notNull().default('pending'),
    reportSnapshot: jsonb().$type<ReportSnapshot>(),
    builtAt: timestamp({ withTimezone: true }),
    /** The PDF in private storage (workers/07). */
    pdfKey: text(),
    /**
     * The code printed on the PDF under its QR code; the public verification page (web/10) looks
     * the report up by it. Set when the PDF is made (workers/07).
     */
    verifyCode: text().unique('report_orders_verify_code_unique'),
    /** Why the PDF couldn't be made after every retry (workers/07); ops sees it (admin/17). */
    pdfError: text(),
    /**
     * The buyer's share link (api/17): a SHA-256 of the random token in the link, so a database
     * leak doesn't leak working links. Making a new link replaces the old one.
     */
    shareTokenHash: text().unique('report_orders_share_token_hash_unique'),
    shareExpiresAt: timestamp({ withTimezone: true }),
    refundedAt: timestamp({ withTimezone: true }),
    refundRef: text(),
    refundReason: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('report_orders_price_not_negative', sql`${t.pricePkr} >= 0`),
    check('report_orders_buyer_phone_format', sql`${t.buyerPhone} ~ '^\\+923[0-9]{9}$'`),
    check(
      'report_orders_built_together',
      sql`(${t.reportSnapshot} IS NULL) = (${t.builtAt} IS NULL)`,
    ),
    check(
      'report_orders_share_together',
      sql`(${t.shareTokenHash} IS NULL) = (${t.shareExpiresAt} IS NULL)`,
    ),
    check('report_orders_locale', sql`${t.locale} IN ('en', 'ur')`),
    check('report_orders_verify_code_format', sql`${t.verifyCode} ~ '^[0-9A-Z]{8}$'`),
    index().on(t.buyerPhone),
    index().on(t.carId),
    index().on(t.status, t.createdAt),
    // The report sweeper: orders ready to build but not built yet (workers/06).
    index('report_orders_unbuilt')
      .on(t.createdAt)
      .where(sql`${t.builtAt} IS NULL`),
    // The PDF sweeper: built orders without a PDF yet (workers/07).
    index('report_orders_no_pdf')
      .on(t.builtAt)
      .where(sql`${t.builtAt} IS NOT NULL AND ${t.pdfKey} IS NULL AND ${t.pdfError} IS NULL`),
  ],
);

/**
 * One row per public search (db/11, api/15), for the product doc's gate metric "searches that find
 * a history" (admin/16). The query is stored normalised; the caller's IP only as a keyed hash,
 * removed after 30 days (workers/08). No phone, no account.
 */
export const searches = pgTable(
  'searches',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** The plate or chassis number as searched, normalised (identifierSearchKey). */
    queryNormalised: text().notNull(),
    /** What it matched as: a current plate, a chassis number, or neither. */
    matchedBy: text(),
    carId: uuid().references(() => cars.id),
    /** At least one record a report would show (REPORTABLE_JOB). */
    found: boolean().notNull(),
    recordsCount: integer().notNull().default(0),
    ipHash: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check('searches_matched_by', sql`${t.matchedBy} IN ('plate', 'chassis')`),
    check('searches_found_has_records', sql`${t.found} = (${t.recordsCount} > 0)`),
    index().on(t.createdAt),
    pgPolicy('searches_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);

/**
 * The pilot's "Would you have paid Rs X for this?" (web/09): one answer per order, from its buyer.
 * The price asked is stored with the answer (surveyPriceFor), for the dashboard's demand test.
 */
export const reportSurveys = pgTable(
  'report_surveys',
  {
    orderId: uuid()
      .primaryKey()
      .references(() => reportOrders.id, { onDelete: 'cascade' }),
    answer: text().notNull(),
    pricePkr: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('report_surveys_answer', sql`${t.answer} IN ('yes', 'maybe', 'no')`), // SURVEY_ANSWERS
    check('report_surveys_price_positive', sql`${t.pricePkr} > 0`),
    index().on(t.createdAt),
    pgPolicy('report_surveys_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);
