import { schema, withSystem } from '@carfax/db';
import { applyPaymentResult } from '@carfax/payments';
import { QUEUES } from '@carfax/queue';
import { and, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import type { WorkerDeps } from './processors';

/** A payment with no answer this long is asked about (plan: 15 minutes). */
export const STATUS_CHECK_AFTER_MINUTES = 15;
/** Still no answer this long after: given up, `expired`. Wallet approvals can take a while. */
export const PAYMENT_EXPIRES_AFTER_MINUTES = 120;
/** A paid-city order nobody paid for this long is cancelled. */
export const UNPAID_ORDER_CANCEL_HOURS = 24;

export interface PaymentStatusResult {
  checked: number;
  paid: number;
  failed: number;
  expired: number;
  errors: number;
  ordersCancelled: number;
}

/**
 * The safety net for dropped callbacks (api/18). Asks each provider about payments still
 * `initiated` 15 minutes on and applies the answer exactly like a callback (applyPaymentResult),
 * so a buyer who paid gets their report. Payments with no answer after 2 hours expire. Paid-city
 * orders with no payment in progress after 24 hours are cancelled.
 */
export async function checkStuckPayments(
  deps: Pick<WorkerDeps, 'db' | 'payments' | 'queues' | 'logger'>,
  now = new Date(),
): Promise<PaymentStatusResult> {
  const result: PaymentStatusResult = {
    checked: 0,
    paid: 0,
    failed: 0,
    expired: 0,
    errors: 0,
    ordersCancelled: 0,
  };
  const p = schema.payments;
  const stuck = await withSystem(deps.db, (tx) =>
    tx
      .select()
      .from(p)
      .where(
        and(
          eq(p.status, 'initiated'),
          lt(p.createdAt, new Date(now.getTime() - STATUS_CHECK_AFTER_MINUTES * 60_000)),
        ),
      )
      .orderBy(p.createdAt)
      .limit(200),
  );
  for (const payment of stuck) {
    result.checked++;
    const tooOld =
      now.getTime() - payment.createdAt.getTime() > PAYMENT_EXPIRES_AFTER_MINUTES * 60_000;
    const provider = deps.payments[payment.provider];
    let outcome: 'paid' | 'failed' | 'pending' | 'error' = 'error';
    if (provider) {
      try {
        const answer = await provider.status(payment.merchantRef, payment.createdAt);
        const applied = await applyPaymentResult(deps.db, {
          ...answer,
          merchantRef: payment.merchantRef,
        });
        if (applied.status === 'paid') {
          outcome = 'paid';
          if (applied.orderWasOpen)
            await deps.queues.enqueue(
              QUEUES.reports,
              'build',
              { orderId: applied.orderId },
              { jobId: applied.orderId },
            );
          else
            deps.logger.error(
              { orderId: applied.orderId, merchantRef: payment.merchantRef },
              'payment arrived for a closed order: refund or deliver it',
            );
        } else if (applied.status === 'failed') outcome = 'failed';
        else if (applied.status === 'refused') {
          deps.logger.warn(
            { merchantRef: payment.merchantRef, reason: applied.reason },
            'payment status refused',
          );
          outcome = 'pending';
        } else outcome = 'pending';
      } catch (error) {
        deps.logger.warn(
          { merchantRef: payment.merchantRef, err: error },
          'payment status check failed',
        );
      }
    }
    if (outcome === 'paid') result.paid++;
    else if (outcome === 'failed') result.failed++;
    else {
      if (outcome === 'error') result.errors++;
      if (tooOld) {
        const expired = await withSystem(deps.db, (tx) =>
          tx
            .update(p)
            .set({ status: 'expired', failureReason: 'no answer from the provider' })
            .where(and(eq(p.id, payment.id), eq(p.status, 'initiated')))
            .returning({ id: p.id }),
        );
        result.expired += expired.length;
      }
    }
  }

  const o = schema.reportOrders;
  const cancelled = await withSystem(deps.db, (tx) =>
    tx
      .update(o)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(o.status, 'pending'),
          sql`${o.pricePkr} > 0`,
          lt(o.createdAt, new Date(now.getTime() - UNPAID_ORDER_CANCEL_HOURS * 3600_000)),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(p)
              .where(and(eq(p.orderId, o.id), inArray(p.status, ['initiated', 'paid']))),
          ),
        ),
      )
      .returning({ id: o.id }),
  );
  result.ordersCancelled = cancelled.length;
  return result;
}
