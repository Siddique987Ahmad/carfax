import { schema } from '@carfax/db';
import { SAMPLE_REPORT_SNAPSHOT } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let n = 0;

/** A built report with its PDF made, as the workers leave it. */
async function madeReport() {
  const { garage, owner } = await createGarage(t.db);
  const customer = await createCustomer(t.db, garage.id, {
    name: 'Bilal Verify-Check',
    phone: '+923457771133',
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
  const verifyCode = `VRFY${String(++n).padStart(4, '0')}`;
  await t.db
    .update(orders)
    .set({
      reportSnapshot: SAMPLE_REPORT_SNAPSHOT,
      builtAt: new Date(),
      pdfKey: `${res.body.id}/${verifyCode}.pdf`,
      verifyCode,
      status: 'delivered',
    })
    .where(eq(orders.id, res.body.id));
  return { id: res.body.id as string, verifyCode };
}

const verify = (code: string, ip = '10.40.0.1') =>
  request(t.app.getHttpServer()).get(`/v1/public/verify/${code}`).set('x-forwarded-for', ip);

describe('QR verification (web/10)', () => {
  it('a code shows the summary to compare with the PDF, without sign-in, in any case', async () => {
    const { verifyCode } = await madeReport();
    const { body } = await verify(verifyCode.toLowerCase()).expect(200);
    const s = SAMPLE_REPORT_SNAPSHOT;
    expect(body).toEqual({
      code: verifyCode,
      withdrawn: false,
      builtAt: s.builtAt,
      car: { make: s.car.make, model: s.car.model, year: s.car.year },
      regNo: s.car.regNo,
      chassisLast4: s.car.chassisLast4,
      records: s.summary.records,
      firstDate: s.summary.firstDate,
      lastDate: s.summary.lastDate,
      lastOdometerKm: s.summary.lastOdometerKm,
      rollbacks: s.summary.rollbacks,
      bodyWork: s.summary.bodyWork,
      underReview: s.summary.underReview,
    });
  });

  it('never the report: no services, garages, cities or personal data', async () => {
    const { verifyCode } = await madeReport();
    const { body } = await verify(verifyCode).expect(200);
    expect(body).not.toHaveProperty('services');
    expect(body).not.toHaveProperty('mileage');
    expect(findPersonalData(body, ['Bilal Verify-Check'], ['+923457771133'])).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/Lahore|Karachi|Bilal/);
  });

  it('a refunded report says it was withdrawn; unknown or malformed codes are 404', async () => {
    const { id, verifyCode } = await madeReport();
    await t.db.update(orders).set({ status: 'refunded' }).where(eq(orders.id, id));
    expect((await verify(verifyCode).expect(200)).body.withdrawn).toBe(true);
    await verify('ZZZZ9999').expect(404);
    await verify('short').expect(404);
    await verify('ABCD-123').expect(404);
  });

  it('guessing codes is limited per IP', async () => {
    for (let i = 0; i < 30; i++) await verify('ZZZZ9999', '10.40.0.9').expect(404);
    await verify('ZZZZ9999', '10.40.0.9').expect(429);
  });
});
