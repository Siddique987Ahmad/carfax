import { createHash, randomBytes } from 'node:crypto';
import { type Db, schema, withSystem } from '@carfax/db';
import {
  type ReportSnapshot,
  ReportSnapshotSchema,
  type SurveyAnswer,
  surveyPriceFor,
} from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, sql } from 'drizzle-orm';
import { getConfig } from '../config';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';
import { StorageService } from '../storage/storage.module';

/** How long a share link works (plan: 30 days). */
export const SHARE_LINK_DAYS = 30;
/** How long a signed PDF link works. Short: the page asks for a new one each time it loads. */
export const PDF_LINK_SECONDS = 300;

export type ReportStatus = 'awaiting_payment' | 'building' | 'ready' | 'cancelled';

export interface ReportView {
  orderId: string;
  /**
   * `awaiting_payment`: a paid order not paid yet (api/18). `building`: the report is being made.
   * `ready`: `report` is set. `cancelled`: refunded or cancelled, nothing to show.
   */
  status: ReportStatus;
  /** `making` until the PDF is made, `failed` if it couldn't be (ops is told, admin/17). */
  pdf: { status: 'making' | 'ready' | 'failed'; url: string | null };
  /** The snapshot as built at order time; checked against the shared schema before it's sent. */
  report: ReportSnapshot | null;
  /** The code printed on the PDF, for the public verification page (web/10). */
  verifyCode: string | null;
  /** Shown on every report (product doc). */
  limits: string;
}

const LIMITS_NOTE =
  'This report shows only what partner workshops recorded. No record is not proof that the car had no accident or repair.';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

type OrderRow = typeof schema.reportOrders.$inferSelect;

/**
 * The report itself (api/17): the buyer's view, the share link and re-sending the link. Only the
 * buyer who ordered it can open it, or anyone holding a share link that hasn't expired. Someone
 * else's order is a 404, not a 403, so order ids can't be probed. The report is the snapshot built
 * at order time (workers/06) and has no customer or owner details: the shared schema is strict,
 * so a field that isn't in it fails the parse instead of reaching the buyer.
 */
export interface VerifySummary {
  code: string;
  withdrawn: boolean;
  builtAt: string;
  car: { make: string | null; model: string | null; year: number | null };
  regNo: string | null;
  chassisLast4: string | null;
  records: number;
  firstDate: string | null;
  lastDate: string | null;
  lastOdometerKm: number | null;
  rollbacks: number;
  bodyWork: number;
  underReview: number;
}

@Injectable()
export class ReportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
  ) {}

  async forBuyer(buyerId: string, orderId: string): Promise<ReportView> {
    return this.view(await this.own(buyerId, orderId));
  }

  async forShareToken(token: string): Promise<ReportView> {
    const o = schema.reportOrders;
    const [order] = await withSystem(this.db, (tx) =>
      tx
        .select()
        .from(o)
        .where(and(eq(o.shareTokenHash, hashToken(token)), gt(o.shareExpiresAt, new Date()))),
    );
    if (!order) throw new AppError('NOT_FOUND', 404, 'This link has expired or does not exist');
    const view = await this.view(order);
    if (view.status !== 'ready')
      throw new AppError('NOT_FOUND', 404, 'This report is not available');
    return view;
  }

  /** A new share link for 30 days; any earlier link for this order stops working. */
  async share(buyerId: string, orderId: string) {
    const order = await this.own(buyerId, orderId);
    if (!order.builtAt || order.status === 'refunded' || order.status === 'cancelled')
      throw new AppError('CONFLICT', 409, 'The report is not ready to share');
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + SHARE_LINK_DAYS * 86_400_000);
    await withSystem(this.db, (tx) =>
      tx
        .update(schema.reportOrders)
        .set({ shareTokenHash: hashToken(token), shareExpiresAt: expiresAt })
        .where(eq(schema.reportOrders.id, orderId)),
    );
    return {
      token,
      url: `${getConfig().PUBLIC_WEB_URL}/s/${token}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Queues the "report ready" WhatsApp (or SMS) again, to the phone the order was made with. */
  async send(buyerId: string, orderId: string) {
    const order = await this.own(buyerId, orderId);
    if (!order.pdfKey) throw new AppError('CONFLICT', 409, 'The report is not ready yet');
    if (!order.buyerPhone)
      throw new AppError('NO_CUSTOMER_PHONE', 409, 'The order has no phone to send it to');
    const [message] = await withSystem(this.db, (tx) =>
      tx
        .insert(schema.messages)
        .values({ kind: 'report', reportOrderId: orderId, locale: order.locale })
        .returning({ id: schema.messages.id }),
    );
    await this.queue.enqueueMessage(message!.id);
    return { queued: true };
  }

  /**
   * The pilot survey for a free report (web/09): the price to ask about and the answer, if given.
   * Not asked for paid orders or a dealer's credit orders (they paid through their plan).
   */
  async survey(buyerId: string, orderId: string) {
    const order = await this.own(buyerId, orderId);
    const ask = order.pricePkr === 0 && !(await this.paidWithCredit(orderId));
    const [row] = await withSystem(this.db, (tx) =>
      tx.select().from(schema.reportSurveys).where(eq(schema.reportSurveys.orderId, orderId)),
    );
    return {
      ask,
      pricePkr: row?.pricePkr ?? surveyPriceFor(orderId),
      answer: (row?.answer ?? null) as SurveyAnswer | null,
    };
  }

  /** Stores the answer once; a second answer is 409, so the counts can't be stuffed. */
  async answerSurvey(buyerId: string, orderId: string, answer: SurveyAnswer) {
    const current = await this.survey(buyerId, orderId);
    if (!current.ask) throw new AppError('CONFLICT', 409, 'This report has no survey');
    if (current.answer) throw new AppError('CONFLICT', 409, 'Already answered');
    const inserted = await withSystem(this.db, (tx) =>
      tx
        .insert(schema.reportSurveys)
        .values({ orderId, answer, pricePkr: current.pricePkr })
        .onConflictDoNothing()
        .returning({ orderId: schema.reportSurveys.orderId }),
    );
    if (inserted.length === 0) throw new AppError('CONFLICT', 409, 'Already answered');
    return { ...current, answer };
  }

  /**
   * What the QR code on a PDF opens (web/10): a summary, never the report. Someone holding a PDF
   * compares the car, date, record count, latest reading and warnings; an edited PDF disagrees.
   * Unknown codes are 404. A refunded or cancelled report says it was withdrawn.
   */
  async verify(code: string): Promise<VerifySummary> {
    const o = schema.reportOrders;
    const [order] = await withSystem(this.db, (tx) =>
      tx.select().from(o).where(eq(o.verifyCode, code.toUpperCase())),
    );
    if (!order?.reportSnapshot) throw new AppError('NOT_FOUND', 404, 'No report has this code');
    const report = ReportSnapshotSchema.parse(order.reportSnapshot);
    return {
      code: order.verifyCode!,
      withdrawn: order.status === 'refunded' || order.status === 'cancelled',
      builtAt: report.builtAt,
      car: { make: report.car.make, model: report.car.model, year: report.car.year },
      regNo: report.car.regNo,
      chassisLast4: report.car.chassisLast4,
      records: report.summary.records,
      firstDate: report.summary.firstDate,
      lastDate: report.summary.lastDate,
      lastOdometerKm: report.summary.lastOdometerKm,
      rollbacks: report.summary.rollbacks,
      bodyWork: report.summary.bodyWork,
      underReview: report.summary.underReview,
    };
  }

  private async paidWithCredit(orderId: string): Promise<boolean> {
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select 1 from dealer_credit_ledger where order_id = ${orderId} and reason = 'use' limit 1`),
    );
    return rows.length > 0;
  }

  private async own(buyerId: string, orderId: string): Promise<OrderRow> {
    const o = schema.reportOrders;
    const [order] = await withSystem(this.db, (tx) =>
      tx
        .select()
        .from(o)
        .where(and(eq(o.id, orderId), eq(o.buyerId, buyerId))),
    );
    if (!order) throw new AppError('NOT_FOUND', 404, 'No such order');
    return order;
  }

  private async view(order: OrderRow): Promise<ReportView> {
    const cancelled = order.status === 'refunded' || order.status === 'cancelled';
    const status: ReportStatus = cancelled
      ? 'cancelled'
      : order.builtAt
        ? 'ready'
        : order.status === 'pending' && order.pricePkr > 0
          ? 'awaiting_payment'
          : 'building';
    const ready = status === 'ready';
    const pdfUrl =
      ready && order.pdfKey
        ? await this.storage.signDownload(
            this.storage.reportsBucket,
            order.pdfKey,
            PDF_LINK_SECONDS,
          )
        : null;
    return {
      orderId: order.id,
      status,
      pdf: {
        status: order.pdfKey ? 'ready' : order.pdfError ? 'failed' : 'making',
        url: pdfUrl,
      },
      report: ready ? ReportSnapshotSchema.parse(order.reportSnapshot) : null,
      verifyCode: ready ? order.verifyCode : null,
      limits: LIMITS_NOTE,
    };
  }
}
