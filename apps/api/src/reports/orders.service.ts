import {
  type Db,
  REPORTABLE_JOB,
  reportCarIds,
  schema,
  spendDealerCredit,
  withSystem,
} from '@carfax/db';
import { identifierSearchKey, reportPrice } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { LIMITS } from '../common/throttle/limits';
import { RateLimiterService } from '../common/throttle/rate-limiter.service';
import type { SessionUser } from '../auth/token.service';
import { DB } from '../db/db.module';
import { matchCarByNumber } from '../public/search.service';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

export interface OrderView {
  id: string;
  carId: string;
  car: { make: string | null; model: string | null; year: number | null } | null;
  pricePkr: number;
  status: string;
  /** True while a paid order waits for payment (api/18). */
  needsPayment: boolean;
  locale: 'en' | 'ur';
  built: boolean;
  pdfReady: boolean;
  createdAt: string;
}

/**
 * Report orders (api/16). The price comes from REPORT_PRICING for the city of the car's latest
 * reportable job. A free order is `pending` at 0 rupees, which the workers treat as ready: the
 * build is queued at once (and the report sweep picks it up anyway). A paid order waits for
 * payment (api/18). Free orders are limited per account per day (LIMITS.freeReports); paid ones
 * aren't, since payment is its own limit.
 */
@Injectable()
export class ReportOrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly limiter: RateLimiterService,
    private readonly queue: QueueService,
  ) {}

  /** The car a searched plate or chassis number means; 404 if none (an order needs a known car). */
  async carIdForNumber(number: string): Promise<string> {
    const match = await withSystem(this.db, (tx) =>
      matchCarByNumber(tx, identifierSearchKey(number)),
    );
    if (!match) throw new AppError('NOT_FOUND', 404, 'Car not found');
    return match.carId;
  }

  async create(
    user: SessionUser,
    carId: string,
    locale: 'en' | 'ur',
    payWith: 'price' | 'credits' = 'price',
  ): Promise<OrderView> {
    if (user.audience !== 'web')
      throw new AppError('FORBIDDEN', 403, 'Sign in on the website to order a report');
    const { price, phone } = await withSystem(this.db, async (tx) => {
      const ids = await reportCarIds(tx, carId);
      if (ids.length === 0) throw new AppError('NOT_FOUND', 404, 'Car not found');
      const {
        rows: [row],
      } = await tx.execute<{ city: string }>(sql`
        select g.city from jobs j join garages g on g.id = j.garage_id
        where j.car_id in ${ids} and ${REPORTABLE_JOB}
        order by j.service_date desc, j.synced_at desc limit 1`);
      const [buyer] = await tx
        .select({ phone: schema.users.phone })
        .from(schema.users)
        .where(eq(schema.users.id, user.id));
      return { price: reportPrice(row?.city), phone: buyer?.phone ?? null };
    });

    if (payWith === 'credits') return this.createWithCredit(user.id, carId, locale, phone);

    if (price === 0) {
      const rule = LIMITS.freeReports;
      const hit = await this.limiter.hit(`freeReports:${user.id}`, rule.windowSeconds);
      if (hit && hit.count > rule.limit)
        throw new AppError('RATE_LIMITED', 429, 'You have reached the free reports for today', {
          retryAfterSeconds: hit.retryAfterSeconds,
        });
    }

    const order = await withSystem(this.db, async (tx) => {
      const [created] = await tx
        .insert(schema.reportOrders)
        .values({ carId, buyerId: user.id, buyerPhone: phone, pricePkr: price, locale })
        .returning({ id: schema.reportOrders.id });
      return created!;
    });
    if (price === 0) await this.queue.enqueueReport('build', order.id, { jobId: order.id });
    return (await this.list(user.id, order.id))[0]!;
  }

  /**
   * A dealer's order paid with one credit (api/19), in any city, free or paid. The order and the
   * credit are one transaction, and spending locks the dealer's account, so parallel orders can't
   * spend more credits than there are. The order is `paid` at 0 rupees (the money came with the
   * plan) and its build is queued at once. Not counted against the free-report limit.
   */
  private async createWithCredit(
    userId: string,
    carId: string,
    locale: 'en' | 'ur',
    phone: string | null,
  ): Promise<OrderView> {
    const order = await withSystem(this.db, async (tx) => {
      const [created] = await tx
        .insert(schema.reportOrders)
        .values({ carId, buyerId: userId, buyerPhone: phone, pricePkr: 0, locale, status: 'paid' })
        .returning({ id: schema.reportOrders.id });
      const spent = await spendDealerCredit(tx, userId, created!.id);
      if (!spent.ok) {
        if (spent.reason === 'no_credits')
          throw new AppError('CONFLICT', 409, 'No report credits left this month', {
            reason: 'no_credits',
          });
        throw new AppError('FORBIDDEN', 403, 'Credits are for dealers on an active plan', {
          reason: spent.reason,
        });
      }
      return created!;
    });
    await this.queue.enqueueReport('build', order.id, { jobId: order.id });
    return (await this.list(userId, order.id))[0]!;
  }

  /** The buyer's own orders, newest first (the last 50), or one of them. */
  async list(buyerId: string, orderId?: string): Promise<OrderView[]> {
    const o = schema.reportOrders;
    const rows = await withSystem(this.db, (tx) =>
      tx
        .select({
          id: o.id,
          carId: o.carId,
          make: schema.cars.make,
          model: schema.cars.model,
          year: schema.cars.year,
          pricePkr: o.pricePkr,
          status: o.status,
          locale: o.locale,
          builtAt: o.builtAt,
          pdfKey: o.pdfKey,
          createdAt: o.createdAt,
        })
        .from(o)
        .leftJoin(schema.cars, eq(schema.cars.id, o.carId))
        .where(and(eq(o.buyerId, buyerId), orderId ? eq(o.id, orderId) : undefined))
        .orderBy(desc(o.createdAt))
        .limit(50),
    );
    return rows.map((r) => ({
      id: r.id,
      carId: r.carId,
      car: r.make || r.model || r.year ? { make: r.make, model: r.model, year: r.year } : null,
      pricePkr: r.pricePkr,
      status: r.status,
      needsPayment: r.status === 'pending' && r.pricePkr > 0,
      locale: r.locale === 'ur' ? 'ur' : 'en',
      built: r.builtAt !== null,
      pdfReady: r.pdfKey !== null,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
