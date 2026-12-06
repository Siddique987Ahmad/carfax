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

/** A car with one approved job at a Lahore garage. */
async function lahoreCar() {
  const { garage, owner } = await createGarage(t.db);
  const { car } = await createCar(t.db, { make: 'Toyota', model: 'Corolla' });
  await createJob(t.db, { garageId: garage.id, carId: car.id, createdBy: owner.id });
  return car;
}

describe('report orders (api/16)', () => {
  it('a free city: pending at 0, the build queued with the order id, no payment step', async () => {
    const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueReport');
    const car = await lahoreCar();
    const phone = nextPhone();
    const { http, userId } = await t.asUser(phone, 'web');
    const res = await http
      .post('/v1/reports/orders')
      .send({ carId: car.id, locale: 'ur' })
      .expect(201);
    expect(res.body).toMatchObject({
      carId: car.id,
      pricePkr: 0,
      status: 'pending',
      needsPayment: false,
      locale: 'ur',
      built: false,
      car: { make: 'Toyota', model: 'Corolla' },
    });
    expect(enqueue).toHaveBeenCalledWith('build', res.body.id, { jobId: res.body.id });
    const [row] = await t.db
      .select()
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, res.body.id));
    expect(row).toMatchObject({ buyerId: userId, buyerPhone: phone, locale: 'ur' });

    const list = await http.get('/v1/reports/orders').expect(200);
    expect(list.body.orders.map((o: { id: string }) => o.id)).toEqual([res.body.id]);
  });

  it('switching the city to paid makes the next order wait for payment', async () => {
    const enqueue = vi.spyOn(t.app.get(QueueService), 'enqueueReport');
    const car = await lahoreCar();
    const { http } = await t.asUser(nextPhone(), 'web');
    REPORT_PRICING.Lahore = { paid: true, pricePkr: 1500 };
    const res = await http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
    expect(res.body).toMatchObject({ pricePkr: 1500, status: 'pending', needsPayment: true });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('a 6th free order in a day is refused; paid orders are not counted', async () => {
    const car = await lahoreCar();
    const { http } = await t.asUser(nextPhone(), 'web');
    for (let i = 0; i < 5; i++)
      await http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
    const res = await http.post('/v1/reports/orders').send({ carId: car.id }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    REPORT_PRICING.Lahore = { paid: true, pricePkr: 1500 };
    await http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
  });

  it('a car with no reportable job is free; an unknown car is 404', async () => {
    const { car } = await createCar(t.db);
    const { http } = await t.asUser(nextPhone(), 'web');
    REPORT_PRICING.Lahore = { paid: true, pricePkr: 1500 };
    const res = await http.post('/v1/reports/orders').send({ carId: car.id }).expect(201);
    expect(res.body.pricePkr).toBe(0);
    await http
      .post('/v1/reports/orders')
      .send({ carId: '00000000-0000-4000-8000-000000000000' })
      .expect(404);
  });

  it('only website sign-ins can order, and buyers see only their own orders', async () => {
    const car = await lahoreCar();
    const garageUser = await t.asUser(nextPhone(), 'garage');
    await garageUser.http.post('/v1/reports/orders').send({ carId: car.id }).expect(403);
    const other = await t.asUser(nextPhone(), 'web');
    const list = await other.http.get('/v1/reports/orders').expect(200);
    expect(list.body.orders).toEqual([]);
    await t.http.post('/v1/reports/orders').send({ carId: car.id }).expect(401);
  });
});
