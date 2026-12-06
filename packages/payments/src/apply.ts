import { type Db, schema, withSystem } from '@carfax/db';
import { and, eq, sql } from 'drizzle-orm';
import type { PaymentResult } from './types';

export type ApplyOutcome =
  | { status: 'paid'; orderId: string; paymentId: string; orderWasOpen: boolean }
  | { status: 'failed'; orderId: string; paymentId: string }
  | { status: 'pending'; orderId: string; paymentId: string }
  | {
      status: 'ignored';
      reason: 'unknown_payment' | 'already_final' | 'duplicate_provider_ref';
      orderId?: string;
    }
  | { status: 'refused'; reason: 'amount_mismatch'; orderId: string; paymentId: string };

/**
 * Records what a provider said about a payment (api/18), from a callback or a status check, in
 * one transaction: the payment row, then the order. Safe to call twice with the same answer: a
 * payment that is already paid, failed or expired doesn't change. A "paid" answer whose amount
 * isn't the attempt's amount changes nothing. The caller queues the report build for `paid`.
 *
 * If the order was cancelled meanwhile (it expired), the payment is still recorded as paid and
 * `orderWasOpen` is false: the money arrived, so ops must deliver or refund it (admin/17).
 */
export async function applyPaymentResult(db: Db, result: PaymentResult): Promise<ApplyOutcome> {
  const p = schema.payments;
  const o = schema.reportOrders;
  return withSystem(db, async (tx) => {
    const [payment] = await tx
      .select()
      .from(p)
      .where(eq(p.merchantRef, result.merchantRef))
      .for('update');
    if (!payment) return { status: 'ignored', reason: 'unknown_payment' } as const;
    const ids = { orderId: payment.orderId, paymentId: payment.id };
    if (payment.status !== 'initiated')
      return { status: 'ignored', reason: 'already_final', orderId: payment.orderId } as const;
    if (result.outcome === 'pending') return { status: 'pending', ...ids } as const;

    if (result.outcome === 'failed') {
      await tx
        .update(p)
        .set({
          status: 'failed',
          failureReason: result.reason,
          providerResponse: result.raw,
          providerRef: result.providerRef,
        })
        .where(eq(p.id, payment.id));
      return { status: 'failed', ...ids } as const;
    }

    if (result.amountPkr !== payment.amountPkr)
      return { status: 'refused', reason: 'amount_mismatch', ...ids } as const;
    if (result.providerRef) {
      const [other] = await tx
        .select({ id: p.id })
        .from(p)
        .where(eq(p.providerRef, result.providerRef));
      if (other)
        return {
          status: 'ignored',
          reason: 'duplicate_provider_ref',
          orderId: payment.orderId,
        } as const;
    }
    await tx
      .update(p)
      .set({
        status: 'paid',
        paidAt: new Date(),
        providerRef: result.providerRef,
        providerResponse: result.raw,
      })
      .where(eq(p.id, payment.id));
    const opened = await tx
      .update(o)
      .set({ status: 'paid' })
      .where(
        and(
          eq(o.id, payment.orderId),
          eq(o.status, 'pending'),
          sql`${o.pricePkr} = ${payment.amountPkr}`,
        ),
      )
      .returning({ id: o.id });
    return { status: 'paid', ...ids, orderWasOpen: opened.length > 0 } as const;
  });
}
