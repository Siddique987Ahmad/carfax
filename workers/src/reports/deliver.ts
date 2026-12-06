import { randomInt } from 'node:crypto';
import { type Db, refundDealerCredit, schema, withSystem } from '@carfax/db';
import type { Locale } from '@carfax/i18n';
import { renderReportHtml, reportPdfFooter } from '@carfax/report-template';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { BucketStorage } from '../storage';
import type { PdfRenderer } from './pdf';

/** No 0/O or 1/I: the code is typed in from paper. */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newVerifyCode = () =>
  Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** The public pages a report links to (web/09, web/10). */
export const reportPageUrl = (publicWebUrl: string, orderId: string) =>
  `${publicWebUrl}/reports/${orderId}`;
export const verifyPageUrl = (publicWebUrl: string, code: string) => `${publicWebUrl}/v/${code}`;

export interface PdfDeps {
  db: Db;
  reports: BucketStorage;
  pdf: PdfRenderer;
  publicWebUrl: string;
}

export type PdfResult =
  | { status: 'delivered'; pdfKey: string; messageId: string | null }
  | { status: 'skipped'; reason: 'not_found' | 'not_built' | 'already_done' | 'gave_up' };

/**
 * A built order's PDF (workers/07): its verification code, the report rendered by
 * @carfax/report-template and printed by Chrome, stored in the private reports bucket. Then the
 * order is `delivered` and, if the buyer gave a phone, a "report ready" message with the link is
 * queued (workers/04). Safe to run twice: an order with a PDF is left alone.
 */
export async function makeOrderPdf(deps: PdfDeps, orderId: string): Promise<PdfResult> {
  const [order] = await withSystem(deps.db, (tx) =>
    tx.select().from(schema.reportOrders).where(eq(schema.reportOrders.id, orderId)),
  );
  if (!order) return { status: 'skipped', reason: 'not_found' };
  if (!order.reportSnapshot) return { status: 'skipped', reason: 'not_built' };
  if (order.pdfKey) return { status: 'skipped', reason: 'already_done' };
  if (order.pdfError) return { status: 'skipped', reason: 'gave_up' };

  const verifyCode = order.verifyCode ?? (await saveVerifyCode(deps.db, orderId));
  const html = await renderReportHtml(order.reportSnapshot, {
    locale: order.locale as Locale,
    verifyUrl: verifyPageUrl(deps.publicWebUrl, verifyCode),
    verifyCode,
  });
  const pdf = await deps.pdf.render(html, {
    footer: reportPdfFooter(order.locale as Locale, verifyCode),
  });
  const pdfKey = `${orderId}/${verifyCode}.pdf`;
  await deps.reports.put(pdfKey, pdf, 'application/pdf');

  return withSystem(deps.db, async (tx) => {
    const [done] = await tx
      .update(schema.reportOrders)
      .set({
        pdfKey,
        status: sql`case when ${schema.reportOrders.status} in ('pending', 'paid') then 'delivered'::order_status else ${schema.reportOrders.status} end`,
      })
      .where(and(eq(schema.reportOrders.id, orderId), isNull(schema.reportOrders.pdfKey)))
      .returning({ buyerPhone: schema.reportOrders.buyerPhone });
    if (!done) return { status: 'skipped', reason: 'already_done' } as const;
    if (!done.buyerPhone) return { status: 'delivered', pdfKey, messageId: null } as const;
    const [message] = await tx
      .insert(schema.messages)
      .values({ kind: 'report', reportOrderId: orderId, locale: order.locale })
      .returning({ id: schema.messages.id });
    return { status: 'delivered', pdfKey, messageId: message!.id } as const;
  });
}

/** Gives the order its verification code (a clash with another order's just picks again). */
async function saveVerifyCode(db: Db, orderId: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const code = newVerifyCode();
    try {
      const [row] = await withSystem(db, (tx) =>
        tx
          .update(schema.reportOrders)
          .set({ verifyCode: sql`coalesce(${schema.reportOrders.verifyCode}, ${code})` })
          .where(eq(schema.reportOrders.id, orderId))
          .returning({ verifyCode: schema.reportOrders.verifyCode }),
      );
      return row!.verifyCode!;
    } catch (error) {
      if (attempt >= 3 || (error as { cause?: { code?: string } }).cause?.code !== '23505')
        throw error;
    }
  }
}

/**
 * After the last retry: the order keeps its snapshot but is marked `pdf_error`, and an audit log
 * entry tells ops (admin/17). A paid order must be refunded; refunds come with payments (api/18).
 */
export async function recordPdfFailure(db: Db, orderId: string, reason: string): Promise<void> {
  const errorCode =
    reason
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'unknown';
  await withSystem(db, async (tx) => {
    const [order] = await tx
      .update(schema.reportOrders)
      .set({ pdfError: errorCode })
      .where(and(eq(schema.reportOrders.id, orderId), isNull(schema.reportOrders.pdfKey)))
      .returning({ status: schema.reportOrders.status, pricePkr: schema.reportOrders.pricePkr });
    if (!order) return;
    // A dealer's credit comes back (api/19); a no-op for orders that used none.
    const creditBack = await refundDealerCredit(tx, orderId, 'The report PDF could not be made');
    await tx.insert(schema.auditLogs).values({
      action: 'report.pdf_failed',
      entity: 'report_order',
      entityId: orderId,
      note:
        order.status === 'paid' && order.pricePkr > 0
          ? 'The report PDF could not be made after every retry. The buyer paid: refund them.'
          : 'The report PDF could not be made after every retry.',
      after: { pdfError: errorCode, ...(creditBack ? { dealerCreditRefunded: true } : {}) },
    });
  });
}

/** Built orders with no PDF 2 minutes later (their queue entry was lost), oldest first. */
export async function ordersWithoutPdf(db: Db, limit = 50): Promise<string[]> {
  return withSystem(db, async (tx) =>
    (
      await tx.execute(sql`
        select id from report_orders
        where built_at is not null and pdf_key is null and pdf_error is null
          and built_at < now() - interval '2 minutes'
        order by built_at limit ${limit}`)
    ).rows.map((r) => (r as { id: string }).id),
  );
}
