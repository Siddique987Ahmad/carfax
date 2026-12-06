import { schema } from '@carfax/db';
import type { ReportSnapshot } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createUser, nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let admin: Http;
let support: Http;
let car: Awaited<ReturnType<typeof createCar>>;
beforeAll(async () => {
  t = await startTestApp();
  admin = (await t.asUser((await createUser(t.db, { roles: ['admin'] })).phone, 'admin')).http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  car = await createCar(t.db);
});
afterAll(async () => {
  await t?.close();
});

const snapshot = {} as ReportSnapshot;
async function order(values: Partial<typeof schema.reportOrders.$inferInsert> = {}) {
  const [o] = await t.db
    .insert(schema.reportOrders)
    .values({ carId: car.car.id, buyerPhone: nextPhone(), ...values })
    .returning();
  return o!;
}
const delivered = () =>
  order({
    status: 'delivered',
    pricePkr: 1500,
    reportSnapshot: snapshot,
    builtAt: new Date(),
    pdfKey: 'x/AAAA2222.pdf',
  });

describe('report orders (admin/17)', () => {
  it('finds an order by its ID, its first 8 characters, the buyer phone and the plate', async () => {
    const o = await delivered();
    const ids = async (q: string) =>
      (await support.get('/v1/admin/orders').query({ q }).expect(200)).body.items.map(
        (i: { id: string }) => i.id,
      );
    expect(await ids(o.id)).toEqual([o.id]);
    expect(await ids(o.id.slice(0, 8).toUpperCase())).toEqual([o.id]);
    expect(await ids(o.buyerPhone!.replace('+92', '0'))).toEqual([o.id]);
    expect(await ids(car.regNo.toLowerCase())).toContain(o.id);
    expect(await ids('nothing-like-it')).toEqual([]);
    const { body } = await support
      .get('/v1/admin/orders')
      .query({ q: o.id, status: 'refunded' })
      .expect(200);
    expect(body.total).toBe(0);
  });

  it('the detail shows the stage, messages and that payments are not live yet', async () => {
    const o = await delivered();
    const { body } = await support.get(`/v1/admin/orders/${o.id}`).expect(200);
    expect(body).toMatchObject({
      id: o.id,
      stage: 'delivered',
      pricePkr: 1500,
      car: { regNo: car.regNo },
      paymentsLive: false,
      payments: [],
    });
    await support.get(`/v1/admin/orders/00000000-0000-4000-8000-000000000000`).expect(404);
  });

  it('resend picks up where the order stopped, and is audited', async () => {
    const q = t.app.get(QueueService);
    const report = vi.spyOn(q, 'enqueueReport').mockResolvedValue();
    const message = vi.spyOn(q, 'enqueueMessage').mockResolvedValue();

    const done = await delivered();
    expect((await support.post(`/v1/admin/orders/${done.id}/resend`).expect(200)).body).toEqual({
      step: 'message',
    });
    const [m] = await t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.reportOrderId, done.id));
    expect(m).toMatchObject({ kind: 'report', status: 'queued' });
    expect(message).toHaveBeenCalledWith(m!.id);

    const failed = await order({
      status: 'paid',
      pricePkr: 1500,
      reportSnapshot: snapshot,
      builtAt: new Date(),
      pdfError: 'timeout',
    });
    expect((await support.post(`/v1/admin/orders/${failed.id}/resend`).expect(200)).body.step).toBe(
      'pdf',
    );
    expect(report).toHaveBeenCalledWith('render-report', failed.id);
    const [after] = await t.db
      .select()
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, failed.id));
    expect(after!.pdfError).toBeNull();

    const unbuilt = await order();
    expect(
      (await support.post(`/v1/admin/orders/${unbuilt.id}/resend`).expect(200)).body.step,
    ).toBe('build');
    expect(report).toHaveBeenCalledWith('build', unbuilt.id);

    const audit = await t.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, failed.id));
    expect(audit.map((a) => a.action)).toContain('report.resend');
    report.mockRestore();
    message.mockRestore();
  });

  it('a refund is super admin only, needs a reason and reference, and is audited', async () => {
    const o = await delivered();
    const body = { reason: 'Paid twice by mistake', reference: 'JC-REF-12345' };
    await support.post(`/v1/admin/orders/${o.id}/refund`).send(body).expect(403);
    await admin.post(`/v1/admin/orders/${o.id}/refund`).send({ reason: 'x' }).expect(400);
    const res = await admin.post(`/v1/admin/orders/${o.id}/refund`).send(body).expect(200);
    expect(res.body).toMatchObject({ status: 'refunded', refund: { ref: 'JC-REF-12345' } });
    await admin.post(`/v1/admin/orders/${o.id}/refund`).send(body).expect(409);
    await admin.post(`/v1/admin/orders/${o.id}/resend`).expect(409);

    const detail = (await support.get(`/v1/admin/orders/${o.id}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'refunded', stage: 'refunded' });
    expect(detail.audit).toEqual([
      expect.objectContaining({ action: 'report.refund', note: 'Paid twice by mistake' }),
    ]);

    const free = await order({
      status: 'delivered',
      reportSnapshot: snapshot,
      builtAt: new Date(),
      pdfKey: 'k',
    });
    await admin.post(`/v1/admin/orders/${free.id}/refund`).send(body).expect(409);
  });

  it('the dashboard counts revenue without refunds', async () => {
    const before = (await support.get('/v1/admin/stats').expect(200)).body.revenue;
    await delivered();
    const refunded = await delivered();
    await admin
      .post(`/v1/admin/orders/${refunded.id}/refund`)
      .send({ reason: 'Wrong car', reference: 'EP-999' })
      .expect(200);
    const after = (await support.get('/v1/admin/stats').expect(200)).body.revenue;
    expect(after.revenuePkr - before.revenuePkr).toBe(1500);
    expect(after.refundedPkr - before.refundedPkr).toBe(1500);
    expect(after.orders - before.orders).toBe(2);
  });
});
