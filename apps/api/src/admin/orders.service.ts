import { type Db, schema, withSystem } from '@carfax/db';
import { identifierSearchKey, normalisePakistanMobile, type OrderStatus } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ORDERS_PAGE_SIZE = 25;

/**
 * Report orders for support (admin/17): find the order a customer quotes, see what happened to it,
 * send the report again, refund it. Payments come with api/18: until then there are no payment
 * attempts, provider callbacks or provider references to show or search, and every refund is a
 * manual one with the team's reference.
 */
@Injectable()
export class AdminOrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly queue: QueueService,
  ) {}

  /**
   * Orders newest first. `q` is an order ID (whole, or the first 8 characters printed on
   * messages), the buyer's phone (any spelling) or a plate the car has or had.
   */
  async list(q: { q?: string; status?: OrderStatus; from?: string; to?: string; page: number }) {
    const where = [sql`true`];
    const text = q.q?.trim();
    if (text) {
      const phone = normalisePakistanMobile(text);
      const plate = identifierSearchKey(text);
      const ors = [];
      if (UUID.test(text)) ors.push(sql`o.id = ${text.toLowerCase()}::uuid`);
      else if (/^[0-9a-f]{8}$/i.test(text))
        ors.push(sql`o.id::text like ${text.toLowerCase() + '%'}`);
      if (phone) ors.push(sql`o.buyer_phone = ${phone}`);
      if (plate.length >= 3)
        ors.push(sql`o.car_id in (select car_id from car_registrations where reg_no = ${plate})`);
      if (ors.length === 0)
        return { items: [], total: 0, page: q.page, pageSize: ORDERS_PAGE_SIZE };
      where.push(sql`(${sql.join(ors, sql` or `)})`);
    }
    if (q.status) where.push(sql`o.status = ${q.status}`);
    // Dates are Pakistan days.
    if (q.from)
      where.push(sql`o.created_at >= (${q.from}::date)::timestamp at time zone 'Asia/Karachi'`);
    if (q.to)
      where.push(sql`o.created_at < (${q.to}::date + 1)::timestamp at time zone 'Asia/Karachi'`);
    const cond = sql.join(where, sql` and `);
    return withSystem(this.db, async (tx) => {
      const [{ total }] = (
        await tx.execute(sql`select count(*)::int as total from report_orders o where ${cond}`)
      ).rows as { total: number }[] as [{ total: number }];
      const { rows } = await tx.execute(sql`
        select o.id, o.status, o.price_pkr, o.buyer_phone, o.created_at, o.built_at, o.pdf_key,
               o.pdf_error, o.refunded_at, o.car_id, c.make, c.model, c.year,
               (select reg_no from car_registrations r where r.car_id = o.car_id
                 order by r.valid_to desc nulls first limit 1) as reg_no
        from report_orders o join cars c on c.id = o.car_id
        where ${cond}
        order by o.created_at desc, o.id
        limit ${ORDERS_PAGE_SIZE} offset ${(q.page - 1) * ORDERS_PAGE_SIZE}`);
      return {
        total,
        page: q.page,
        pageSize: ORDERS_PAGE_SIZE,
        items: rows.map((r) => ({
          id: String(r.id),
          status: r.status as OrderStatus,
          pricePkr: Number(r.price_pkr),
          buyerPhone: str(r.buyer_phone),
          createdAt: iso(r.created_at)!,
          car: {
            id: String(r.car_id),
            name: [r.make, r.model].filter(Boolean).join(' ') || null,
            year: r.year === null ? null : Number(r.year),
            regNo: str(r.reg_no),
          },
          stage: stage(r),
        })),
      };
    });
  }

  /** One order: the car, each step's time, the messages sent with its link, and its audit trail. */
  async detail(id: string) {
    return withSystem(this.db, async (tx) => {
      const rows = async (q: ReturnType<typeof sql>) =>
        (await tx.execute(q)).rows as Record<string, unknown>[];
      const [o] = await rows(sql`
        select o.*, c.make, c.model, c.year,
               (select reg_no from car_registrations r where r.car_id = o.car_id
                 order by r.valid_to desc nulls first limit 1) as reg_no
        from report_orders o join cars c on c.id = o.car_id where o.id = ${id}`);
      if (!o) throw new AppError('NOT_FOUND', 404, 'No such order');
      const messages = await rows(sql`
        select id, status, channel, created_at, status_at, error_code
        from messages where report_order_id = ${id} order by created_at`);
      const audit = await rows(sql`
        select a.id, a.action, a.note, a.after, a.created_at, u.name as actor_name
        from audit_logs a left join users u on u.id = a.actor_id
        where a.entity = 'report_order' and a.entity_id = ${id}
        order by a.created_at, a.id`);
      return {
        id,
        status: o.status as OrderStatus,
        stage: stage(o),
        pricePkr: Number(o.price_pkr),
        buyerPhone: str(o.buyer_phone),
        locale: String(o.locale),
        verifyCode: str(o.verify_code),
        pdfError: str(o.pdf_error),
        createdAt: iso(o.created_at)!,
        builtAt: iso(o.built_at),
        refund: o.refunded_at
          ? { at: iso(o.refunded_at)!, ref: str(o.refund_ref), reason: str(o.refund_reason) }
          : null,
        car: {
          id: String(o.car_id),
          name: [o.make, o.model].filter(Boolean).join(' ') || null,
          year: o.year === null ? null : Number(o.year),
          regNo: str(o.reg_no),
        },
        messages: messages.map((m) => ({
          id: String(m.id),
          status: String(m.status),
          channel: str(m.channel),
          createdAt: iso(m.created_at)!,
          statusAt: iso(m.status_at),
          errorCode: str(m.error_code),
        })),
        audit: audit.map((a) => ({
          id: Number(a.id),
          action: String(a.action),
          note: str(a.note),
          at: iso(a.created_at)!,
          by: str(a.actor_name),
        })),
        // Payments come with api/18.
        paymentsLive: false,
        payments: [] as never[],
        callbacks: [] as never[],
      };
    });
  }

  /**
   * Sends the report again, picking up wherever it stopped: an unbuilt order is built, a built
   * one without a PDF gets one (after a PDF failure too), and a finished one gets a new "report
   * ready" message to the buyer's phone. Audited.
   */
  async resend(actorId: string, id: string) {
    const result = await withSystem(this.db, async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.reportOrders)
        .where(eq(schema.reportOrders.id, id))
        .for('update');
      if (!order) throw new AppError('NOT_FOUND', 404, 'No such order');
      if (order.status === 'cancelled' || order.status === 'refunded')
        throw new AppError('CONFLICT', 409, `The order is ${order.status}`);
      let step: 'build' | 'pdf' | 'message';
      let messageId: string | null = null;
      if (!order.builtAt) step = 'build';
      else if (!order.pdfKey) {
        step = 'pdf';
        if (order.pdfError)
          await tx
            .update(schema.reportOrders)
            .set({ pdfError: null })
            .where(eq(schema.reportOrders.id, id));
      } else {
        if (!order.buyerPhone)
          throw new AppError('NO_CUSTOMER_PHONE', 409, 'The buyer gave no phone to send it to');
        step = 'message';
        const [m] = await tx
          .insert(schema.messages)
          .values({ kind: 'report', reportOrderId: id, locale: order.locale })
          .returning({ id: schema.messages.id });
        messageId = m!.id;
      }
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'report.resend',
        entity: 'report_order',
        entityId: id,
        after: { step, ...(order.pdfError ? { clearedPdfError: order.pdfError } : {}) },
      });
      return { step, messageId };
    });
    if (result.step === 'build') await this.queue.enqueueReport('build', id);
    else if (result.step === 'pdf') await this.queue.enqueueReport('render-report', id);
    else await this.queue.enqueueMessage(result.messageId!);
    return { step: result.step };
  }

  /**
   * Refunds a paid order: it becomes `refunded` with the reason and the provider's or bank's
   * reference. No provider refund API is wired yet (api/18), so every refund is made by hand in
   * the provider's portal first, then recorded here. Audited.
   */
  async refund(actorId: string, id: string, input: { reason: string; reference: string }) {
    return withSystem(this.db, async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.reportOrders)
        .where(eq(schema.reportOrders.id, id))
        .for('update');
      if (!order) throw new AppError('NOT_FOUND', 404, 'No such order');
      if (order.status === 'refunded') throw new AppError('CONFLICT', 409, 'Already refunded');
      if (order.status !== 'paid' && order.status !== 'delivered')
        throw new AppError('CONFLICT', 409, `A ${order.status} order has nothing to refund`);
      if (order.pricePkr === 0)
        throw new AppError('CONFLICT', 409, 'This report was free: there is nothing to refund');
      const [done] = await tx
        .update(schema.reportOrders)
        .set({
          status: 'refunded',
          refundedAt: sql`now()`,
          refundRef: input.reference,
          refundReason: input.reason,
        })
        .where(eq(schema.reportOrders.id, id))
        .returning();
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'report.refund',
        entity: 'report_order',
        entityId: id,
        note: input.reason,
        before: { status: order.status },
        after: {
          status: 'refunded',
          pricePkr: order.pricePkr,
          method: 'manual',
          reference: input.reference,
        },
      });
      return {
        id,
        status: 'refunded' as const,
        refund: { at: done!.refundedAt!.toISOString(), ref: input.reference, reason: input.reason },
      };
    });
  }
}

/** Where the order is, in support's words. */
function stage(o: Record<string, unknown>) {
  if (o.status === 'refunded') return 'refunded' as const;
  if (o.status === 'cancelled') return 'cancelled' as const;
  if (o.pdf_error) return 'pdf_failed' as const;
  if (o.pdf_key) return 'delivered' as const;
  if (o.built_at) return 'making_pdf' as const;
  return 'building' as const;
}
