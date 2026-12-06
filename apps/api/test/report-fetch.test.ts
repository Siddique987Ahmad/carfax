import { schema } from '@carfax/db';
import { SAMPLE_REPORT_SNAPSHOT } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createCustomer, createGarage, createJob, nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';
import { findPersonalData } from './privacy';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t?.close();
});

const orders = schema.reportOrders;

/** A buyer with a free order for a car whose job has a named customer. */
async function order() {
  const { garage, owner } = await createGarage(t.db);
  const customer = await createCustomer(t.db, garage.id, {
    name: 'Bilal Report-Check',
    phone: '+923457771122',
  });
  const { car } = await createCar(t.db);
  await createJob(t.db, {
    garageId: garage.id,
    carId: car.id,
    createdBy: owner.id,
    customerId: customer.id,
  });
  const buyer = await t.asUser(nextPhone(), 'web');
  const res = await buyer.http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
  return { buyer, id: res.body.id as string, customer };
}

/** What the workers do: build the snapshot (workers/06), then the PDF (workers/07). */
const build = (id: string) =>
  t.db
    .update(orders)
    .set({ reportSnapshot: SAMPLE_REPORT_SNAPSHOT, builtAt: new Date() })
    .where(eq(orders.id, id));
let codes = 0;
const makePdf = (id: string) => {
  const verifyCode = `ABCD${String(++codes).padStart(4, '0')}`;
  return t.db
    .update(orders)
    .set({ pdfKey: `${id}/${verifyCode}.pdf`, verifyCode, status: 'delivered' })
    .where(eq(orders.id, id));
};

describe('report delivery (api/17)', () => {
  it('the buyer sees building, then the report, then a short-lived PDF link', async () => {
    const { buyer, id } = await order();
    let res = await buyer.http.get(`/v1/reports/${id}`).expect(200);
    expect(res.body).toMatchObject({ status: 'building', report: null, pdf: { status: 'making' } });

    await build(id);
    res = await buyer.http.get(`/v1/reports/${id}`).expect(200);
    expect(res.body).toMatchObject({ status: 'ready', pdf: { status: 'making', url: null } });
    expect(res.body.report).toEqual(SAMPLE_REPORT_SNAPSHOT);
    expect(res.body.limits).toMatch(/partner workshops/);

    await makePdf(id);
    res = await buyer.http.get(`/v1/reports/${id}`).expect(200);
    expect(res.body.pdf.status).toBe('ready');
    expect(res.body.pdf.url).toContain(`${id}/ABCD0001.pdf`);
    expect(res.body.pdf.url).toMatch(/X-Amz-Expires=300/);
    expect(res.body.verifyCode).toBe('ABCD0001');
  });

  it("another buyer's order is 404, and a paid order shows awaiting payment", async () => {
    const { id } = await order();
    const other = await t.asUser(nextPhone(), 'web');
    await other.http.get(`/v1/reports/${id}`).expect(404);
    await other.http.post(`/v1/reports/${id}/share`).expect(404);
    await other.http.post(`/v1/reports/${id}/send`).expect(404);

    const { buyer, id: paid } = await order();
    await t.db.update(orders).set({ pricePkr: 1500 }).where(eq(orders.id, paid));
    const res = await buyer.http.get(`/v1/reports/${paid}`).expect(200);
    expect(res.body.status).toBe('awaiting_payment');
  });

  it('a share link works without sign-in for 30 days, then stops; a new link replaces it', async () => {
    const { buyer, id } = await order();
    await buyer.http.post(`/v1/reports/${id}/share`).expect(409);
    await build(id);
    const first = await buyer.http.post(`/v1/reports/${id}/share`).expect(201);
    expect(first.body.url).toBe(`http://localhost:3001/s/${first.body.token}`);
    const days = (Date.parse(first.body.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    const shared = await t.http.get(`/v1/public/reports/${first.body.token}`).expect(200);
    expect(shared.body.report).toEqual(SAMPLE_REPORT_SNAPSHOT);

    const [row] = await t.db.select().from(orders).where(eq(orders.id, id));
    expect(row!.shareTokenHash).not.toBe(first.body.token);

    await t.db
      .update(orders)
      .set({ shareExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(orders.id, id));
    await t.http.get(`/v1/public/reports/${first.body.token}`).expect(404);

    const second = await buyer.http.post(`/v1/reports/${id}/share`).expect(201);
    await t.http.get(`/v1/public/reports/${second.body.token}`).expect(200);
    await t.http.get(`/v1/public/reports/${first.body.token}`).expect(404);
    await t.http.get('/v1/public/reports/not-a-token').expect(404);
  });

  it('send queues a report message to the order phone once the PDF exists', async () => {
    const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueMessage');
    const { buyer, id } = await order();
    await buyer.http.post(`/v1/reports/${id}/send`).expect(409);
    await build(id);
    await makePdf(id);
    await buyer.http.post(`/v1/reports/${id}/send`).expect(202);
    const sent = await t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.reportOrderId, id));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.kind).toBe('report');
    expect(enqueue).toHaveBeenCalledWith(sent[0]!.id);
    enqueue.mockRestore();
  });

  it('neither the buyer nor a share link sees the customer or owner', async () => {
    const { buyer, id, customer } = await order();
    await build(id);
    await makePdf(id);
    const own = await buyer.http.get(`/v1/reports/${id}`).expect(200);
    const share = await buyer.http.post(`/v1/reports/${id}/share`).expect(201);
    const shared = await t.http.get(`/v1/public/reports/${share.body.token}`).expect(200);
    for (const res of [own, shared])
      expect(findPersonalData(res.text, [customer.name!], [customer.phone!])).toEqual([]);
  });
});
