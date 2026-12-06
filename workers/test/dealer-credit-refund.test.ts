import { dealerBalance, schema, spendDealerCredit, withSystem } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordPdfFailure } from '../src/reports/deliver';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

let phones = 0;
/** A dealer with 3 credits and one credit order. */
async function creditOrder() {
  const [u] = await w.owner
    .insert(schema.users)
    .values({ phone: `+92311${String(++phones).padStart(7, '0')}` })
    .returning();
  const [account] = await w.owner
    .insert(schema.dealerAccounts)
    .values({
      userId: u!.id,
      businessName: 'Deals',
      planName: 'Basic',
      monthlyCredits: 3,
      pricePkr: 5000,
    })
    .returning();
  await w.owner
    .insert(schema.dealerCreditLedger)
    .values({ dealerAccountId: account!.id, change: 3, reason: 'grant', note: 'test' });
  const carId = await w.car();
  const [order] = await w.owner
    .insert(schema.reportOrders)
    .values({ carId, buyerId: u!.id, status: 'paid' })
    .returning();
  const spent = await withSystem(w.deps.db, (tx) => spendDealerCredit(tx, u!.id, order!.id));
  expect(spent).toEqual({ ok: true, balance: 2 });
  return { accountId: account!.id, orderId: order!.id };
}
const balance = (id: string) => withSystem(w.deps.db, (tx) => dealerBalance(tx, id));

describe('dealer credit refunds (api/19)', () => {
  it('a report that fails for good gives the credit back, once', async () => {
    const { accountId, orderId } = await creditOrder();
    await recordPdfFailure(w.deps.db, orderId, 'Chrome crashed');
    expect(await balance(accountId)).toBe(3);
    await recordPdfFailure(w.deps.db, orderId, 'Chrome crashed');
    expect(await balance(accountId)).toBe(3);
    const rows = await w.owner
      .select()
      .from(schema.dealerCreditLedger)
      .where(eq(schema.dealerCreditLedger.orderId, orderId));
    expect(rows.map((r) => [r.reason, r.change]).sort()).toEqual([
      ['refund', 1],
      ['use', -1],
    ]);
    const [audit] = await w.owner
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, orderId));
    expect(audit!.after).toMatchObject({ dealerCreditRefunded: true });
  });

  it('an order that used no credit gets nothing back', async () => {
    const carId = await w.car();
    const [order] = await w.owner.insert(schema.reportOrders).values({ carId }).returning();
    await recordPdfFailure(w.deps.db, order!.id, 'Chrome crashed');
    const rows = await w.owner
      .select()
      .from(schema.dealerCreditLedger)
      .where(eq(schema.dealerCreditLedger.orderId, order!.id));
    expect(rows).toEqual([]);
  });
});
