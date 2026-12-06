import { schema } from '@carfax/db';
import type { FakeProvider } from '@carfax/payments';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkStuckPayments } from '../src/payment-status';
import { SCHEDULES } from '../src/schedules';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
let refs = 0;

/** A paid-city order with one payment attempt made `age` minutes ago. */
async function attempt(age: number, provider: 'jazzcash' | 'card' = 'jazzcash') {
  const carId = await w.car();
  const [order] = await w.owner
    .insert(schema.reportOrders)
    .values({ carId, pricePkr: 1500, createdAt: minutesAgo(age) })
    .returning();
  const merchantRef = `CF${String(++refs).padStart(18, '0')}`;
  const [payment] = await w.owner
    .insert(schema.payments)
    .values({
      orderId: order!.id,
      provider,
      merchantRef,
      amountPkr: 1500,
      createdAt: minutesAgo(age),
    })
    .returning();
  return { order: order!, payment: payment! };
}
const fake = (name: 'jazzcash' | 'card') => w.deps.payments[name] as FakeProvider;
const row = async (id: string) =>
  (await w.owner.select().from(schema.payments).where(eq(schema.payments.id, id)))[0]!;
const orderRow = async (id: string) =>
  (await w.owner.select().from(schema.reportOrders).where(eq(schema.reportOrders.id, id)))[0]!;

describe('payment status check (api/18)', () => {
  it('runs every 5 minutes', () => {
    expect(SCHEDULES.find((s) => s.id === 'payment-status')).toMatchObject({
      name: 'payment-status',
      every: 300_000,
    });
  });

  it('a payment whose callback never came is completed: paid, order paid, build queued', async () => {
    const enqueue = vi.spyOn(w.deps.queues, 'enqueue');
    const { order, payment } = await attempt(20);
    fake('jazzcash').answers.set(payment.merchantRef, {
      merchantRef: payment.merchantRef,
      outcome: 'paid',
      providerRef: 'JC-LATE-1',
      amountPkr: 1500,
      reason: null,
      raw: {},
    });
    const result = await checkStuckPayments(w.deps);
    expect(result.paid).toBe(1);
    expect(await row(payment.id)).toMatchObject({ status: 'paid', providerRef: 'JC-LATE-1' });
    expect((await orderRow(order.id)).status).not.toBe('pending');
    expect(enqueue).toHaveBeenCalledWith(
      'reports',
      'build',
      { orderId: order.id },
      { jobId: order.id },
    );
    enqueue.mockRestore();
    // Run again: nothing changes.
    const again = await checkStuckPayments(w.deps);
    expect(again.paid).toBe(0);
  });

  it('a recent payment is left alone; a wrong amount from the provider changes nothing', async () => {
    const recent = await attempt(5);
    const wrong = await attempt(20, 'card');
    fake('card').answers.set(wrong.payment.merchantRef, {
      merchantRef: wrong.payment.merchantRef,
      outcome: 'paid',
      providerRef: 'C-1',
      amountPkr: 15,
      reason: null,
      raw: {},
    });
    await checkStuckPayments(w.deps);
    expect((await row(recent.payment.id)).status).toBe('initiated');
    expect((await row(wrong.payment.id)).status).toBe('initiated');
    expect((await orderRow(wrong.order.id)).status).toBe('pending');
  });

  it('no answer after 2 hours: expired; an unpaid order after 24 hours is cancelled', async () => {
    const old = await attempt(150);
    await checkStuckPayments(w.deps);
    expect(await row(old.payment.id)).toMatchObject({ status: 'expired' });
    expect((await orderRow(old.order.id)).status).toBe('pending');
    const result = await checkStuckPayments(w.deps, new Date(Date.now() + 25 * 3600_000));
    expect(result.ordersCancelled).toBeGreaterThanOrEqual(1);
    expect((await orderRow(old.order.id)).status).toBe('cancelled');
  });
});
