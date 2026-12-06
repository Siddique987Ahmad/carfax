import { schema } from '@carfax/db';
import { REPORT_PRICING } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createGarage, createJob, nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t?.close();
});
afterEach(() => {
  REPORT_PRICING.Lahore = { paid: false, pricePkr: 0 };
  vi.restoreAllMocks();
});

/** A signed-in dealer with `credits` granted, and a Lahore car to order reports for. */
async function dealer(credits: number, status: 'active' | 'paused' = 'active') {
  const session = await t.asUser(nextPhone(), 'web');
  const [account] = await t.db
    .insert(schema.dealerAccounts)
    .values({
      userId: session.userId,
      businessName: 'Lahore Auto Deals',
      planName: 'Basic',
      monthlyCredits: 20,
      pricePkr: 5000,
      status,
    })
    .returning();
  if (credits > 0)
    await t.db.insert(schema.dealerCreditLedger).values({
      dealerAccountId: account!.id,
      change: credits,
      reason: 'grant',
      note: 'Pilot dealer, internal note',
    });
  const { garage, owner } = await createGarage(t.db);
  const { car } = await createCar(t.db);
  await createJob(t.db, { garageId: garage.id, carId: car.id, createdBy: owner.id });
  return { ...session, accountId: account!.id, carId: car.id };
}
const order = (http: Awaited<ReturnType<typeof dealer>>['http'], carId: string) =>
  http.post('/v1/reports/orders').send({ carId, payWith: 'credits' });

describe('dealer credits (api/19)', () => {
  it('a credit order is paid and queued, in a paid city too, and the balance drops by one', async () => {
    const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueReport');
    const d = await dealer(3);
    REPORT_PRICING.Lahore = { paid: true, pricePkr: 1500 };
    const res = await order(d.http, d.carId).expect(201);
    expect(res.body).toMatchObject({ status: 'paid', pricePkr: 0, needsPayment: false });
    expect(enqueue).toHaveBeenCalledWith('build', res.body.id, { jobId: res.body.id });

    const credits = await d.http.get('/v1/dealer/credits').expect(200);
    expect(credits.body).toMatchObject({ planName: 'Basic', status: 'active', balance: 2 });
    expect(credits.body.ledger).toEqual([
      expect.objectContaining({ change: -1, reason: 'use', orderId: res.body.id }),
      expect.objectContaining({ change: 3, reason: 'grant', note: null }),
    ]);
  });

  it('10 orders at once with 5 credits: exactly 5 succeed', async () => {
    const d = await dealer(5);
    const results = await Promise.all(Array.from({ length: 10 }, () => order(d.http, d.carId)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s === 409)).toHaveLength(5);
    for (const r of results.filter((x) => x.status === 409))
      expect(r.body.error.details).toEqual({ reason: 'no_credits' });
    const credits = await d.http.get('/v1/dealer/credits').expect(200);
    expect(credits.body.balance).toBe(0);
    // Refused orders left nothing behind.
    const orders = await t.db
      .select()
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.buyerId, d.userId));
    expect(orders).toHaveLength(5);
  });

  it('credit orders are not counted as free reports', async () => {
    const d = await dealer(7);
    for (let i = 0; i < 7; i++) await order(d.http, d.carId).expect(201);
  });

  it('only active dealers can pay with credits; others are 403, non-dealers have no credits page', async () => {
    const paused = await dealer(3, 'paused');
    const res = await order(paused.http, paused.carId).expect(403);
    expect(res.body.error.details).toEqual({ reason: 'not_active' });

    const buyer = await t.asUser(nextPhone(), 'web');
    const r2 = await order(buyer.http, paused.carId).expect(403);
    expect(r2.body.error.details).toEqual({ reason: 'no_dealer' });
    await buyer.http.get('/v1/dealer/credits').expect(404);
  });
});
