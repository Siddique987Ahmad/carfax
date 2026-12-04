import { ORDER_STATUSES, type ReportSnapshot } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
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
