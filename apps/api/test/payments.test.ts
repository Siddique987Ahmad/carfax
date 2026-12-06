import { schema } from '@carfax/db';
import { FakeProvider, JazzCashProvider } from '@carfax/payments';
import { REPORT_PRICING } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { PAYMENT_PROVIDERS_TOKEN, type ProviderRegistry } from '../src/payments/payments.service';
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

/** A buyer with an order for a Lahore car; Lahore charges 1500 unless `free`. */
async function paidOrder(app: TestApp = t, free = false) {
  const { garage, owner } = await createGarage(app.db);
  const { car } = await createCar(app.db);
  await createJob(app.db, { garageId: garage.id, carId: car.id, createdBy: owner.id });
  const buyer = await app.asUser(nextPhone(), 'web');
  if (!free) REPORT_PRICING.Lahore = { paid: true, pricePkr: 1500 };
  const res = await buyer.http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
  return { buyer, orderId: res.body.id as string };
}
const payment = async (merchantRef: string) =>
  (
    await t.db.select().from(schema.payments).where(eq(schema.payments.merchantRef, merchantRef))
  )[0]!;
const order = async (id: string) =>
  (await t.db.select().from(schema.reportOrders).where(eq(schema.reportOrders.id, id)))[0]!;
const fake = (name: 'jazzcash' | 'easypaisa' | 'card') =>
  t.app.get<ProviderRegistry>(PAYMENT_PROVIDERS_TOKEN)[name] as FakeProvider;

describe('payments (api/18), fake providers', () => {
  it('each provider: init, a signed callback, the order paid and its build queued', async () => {
    for (const provider of ['jazzcash', 'easypaisa', 'card'] as const) {
      const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueReport');
      const { buyer, orderId } = await paidOrder();
      const init = await buyer.http
        .post(`/v1/payments/${provider}/init`)
        .send({ orderId })
        .expect(201);
      expect(init.body.merchantRef).toMatch(/^CF[0-9A-Z]{18}$/);
      expect(init.body.checkout.url).toContain(`/dev/pay?provider=${provider}`);
      expect(await payment(init.body.merchantRef)).toMatchObject({
        status: 'initiated',
        amountPkr: 1500,
      });

      const cb = fake(provider).callback(init.body.merchantRef, 1500, 'paid');
      const res = await t.http.post(`/v1/payments/${provider}/callback`).send(cb).expect(200);
      expect(res.body).toEqual({ outcome: 'paid' });
      expect(await payment(init.body.merchantRef)).toMatchObject({
        status: 'paid',
        providerRef: cb.transactionId,
      });
      expect((await order(orderId)).status).toBe('paid');
      expect(enqueue).toHaveBeenCalledWith('build', orderId, { jobId: orderId });

      const status = await buyer.http.get(`/v1/payments/${orderId}/status`).expect(200);
      expect(status.body).toMatchObject({
        orderStatus: 'paid',
        paid: true,
        payments: [{ provider, status: 'paid' }],
      });
      enqueue.mockRestore();
    }
  });

  it('a bad signature or a wrong amount changes nothing and is logged', async () => {
    const { buyer, orderId } = await paidOrder();
    const init = await buyer.http.post('/v1/payments/card/init').send({ orderId }).expect(201);
    const ref = init.body.merchantRef;
    const good = fake('card').callback(ref, 1500, 'paid');

    await t.http
      .post('/v1/payments/card/callback')
      .send({ ...good, signature: 'f'.repeat(64) })
      .expect(400);
    await t.http
      .post('/v1/payments/card/callback')
      .send({ ...good, amount: '15' })
      .expect(400);
    const wrongAmount = fake('card').callback(ref, 15, 'paid');
    await t.http.post('/v1/payments/card/callback').send(wrongAmount).expect(400);

    expect((await payment(ref)).status).toBe('initiated');
    expect((await order(orderId)).status).toBe('pending');
    const refused = t.logs.filter((l) => l.includes('payment callback refused'));
    expect(refused.some((l) => l.includes('bad_signature'))).toBe(true);
    expect(refused.some((l) => l.includes('amount_mismatch') && l.includes(ref))).toBe(true);
  });

  it('a repeated callback changes nothing and queues no second build', async () => {
    const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueReport');
    const { buyer, orderId } = await paidOrder();
    const init = await buyer.http.post('/v1/payments/jazzcash/init').send({ orderId }).expect(201);
    const cb = fake('jazzcash').callback(init.body.merchantRef, 1500, 'paid');
    await t.http.post('/v1/payments/jazzcash/callback').send(cb).expect(200);
    const again = await t.http.post('/v1/payments/jazzcash/callback').send(cb).expect(200);
    expect(again.body).toEqual({ outcome: 'ignored' });
    expect(enqueue).toHaveBeenCalledTimes(1);
    // The same provider transaction can't pay a second attempt either.
    const { buyer: b2, orderId: o2 } = await paidOrder();
    const init2 = await b2.http
      .post('/v1/payments/jazzcash/init')
      .send({ orderId: o2 })
      .expect(201);
    const replay = fake('jazzcash').callback(
      init2.body.merchantRef,
      1500,
      'paid',
      cb.transactionId,
    );
    await t.http.post('/v1/payments/jazzcash/callback').send(replay).expect(200);
    expect((await payment(init2.body.merchantRef)).status).toBe('initiated');
  });

  it('a declined payment leaves the order open to try again', async () => {
    const { buyer, orderId } = await paidOrder();
    const first = await buyer.http.post('/v1/payments/card/init').send({ orderId }).expect(201);
    await buyer.http
      .post('/v1/payments/card/simulate')
      .send({ merchantRef: first.body.merchantRef, outcome: 'failed' })
      .expect(200);
    expect(await payment(first.body.merchantRef)).toMatchObject({
      status: 'failed',
      failureReason: 'declined (fake)',
    });
    expect((await order(orderId)).status).toBe('pending');
    const second = await buyer.http
      .post('/v1/payments/easypaisa/init')
      .send({ orderId })
      .expect(201);
    await buyer.http
      .post('/v1/payments/easypaisa/simulate')
      .send({ merchantRef: second.body.merchantRef })
      .expect(200);
    expect((await order(orderId)).status).toBe('paid');
    await buyer.http.post('/v1/payments/card/init').send({ orderId }).expect(409);
  });

  it("free orders need no payment; another buyer's order is 404", async () => {
    const { buyer, orderId } = await paidOrder(t, true);
    await buyer.http.post('/v1/payments/jazzcash/init').send({ orderId }).expect(409);
    const other = await t.asUser(nextPhone(), 'web');
    await other.http.post('/v1/payments/jazzcash/init').send({ orderId }).expect(404);
    await other.http.get(`/v1/payments/${orderId}/status`).expect(404);
    await buyer.http.post('/v1/payments/paypal/init').send({ orderId }).expect(400);
  });
});

describe('payments (api/18), JazzCash sandbox settings', () => {
  let s: TestApp;
  const settings = { merchantId: 'MC12345', password: 'pw', integritySalt: 'salt-abc' };
  beforeAll(async () => {
    s = await startTestApp({
      env: {
        PAYMENTS_PROVIDER: 'sandbox',
        JAZZCASH_MERCHANT_ID: settings.merchantId,
        JAZZCASH_PASSWORD: settings.password,
        JAZZCASH_INTEGRITY_SALT: settings.integritySalt,
        API_PUBLIC_URL: 'https://api.carfax.test',
      },
    });
  });
  afterAll(async () => {
    await s?.close();
  });

  it('checkout posts to JazzCash; its browser callback is checked and redirects to the report', async () => {
    const jc = new JazzCashProvider({ ...settings, baseUrl: '' });
    const { buyer, orderId } = await paidOrder(s);
    const init = await buyer.http.post('/v1/payments/jazzcash/init').send({ orderId }).expect(201);
    expect(init.body.checkout).toMatchObject({
      method: 'POST',
      url: 'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/',
      fields: {
        pp_Amount: '150000',
        pp_ReturnURL: 'https://api.carfax.test/v1/payments/jazzcash/callback',
      },
    });
    expect(init.body.checkout.fields.pp_SecureHash).toBe(jc.sign(init.body.checkout.fields));

    const back: Record<string, string> = {
      pp_TxnRefNo: init.body.merchantRef,
      pp_Amount: '150000',
      pp_ResponseCode: '000',
      pp_ResponseMessage: 'Thank you for Using JazzCash',
      pp_RetreivalReferenceNo: '221206123456',
      pp_MerchantID: settings.merchantId,
    };
    await s.http
      .post('/v1/payments/jazzcash/callback')
      .type('form')
      .send({ ...back, pp_SecureHash: 'A'.repeat(64) })
      .expect(400);
    const res = await s.http
      .post('/v1/payments/jazzcash/callback')
      .type('form')
      .send({ ...back, pp_SecureHash: jc.sign(back) })
      .expect(303);
    expect(res.headers.location).toBe(`http://localhost:3001/reports/${orderId}?payment=done`);
    const [o] = await s.db
      .select()
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, orderId));
    expect(o!.status).toBe('paid');
  });

  it('a provider without settings is unavailable', async () => {
    const { buyer, orderId } = await paidOrder(s);
    const res = await buyer.http.post('/v1/payments/easypaisa/init').send({ orderId }).expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});
