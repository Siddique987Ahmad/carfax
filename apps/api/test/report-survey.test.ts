import { schema } from '@carfax/db';
import { REPORT_PRICING, SURVEY_PRICES_PKR, surveyPriceFor } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createGarage, createJob, createUser, nextPhone, nextPlate } from './factories';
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
});

async function carWithJob() {
  const { garage, owner } = await createGarage(t.db);
  const made = await createCar(t.db, { make: 'Honda', model: 'City' });
  await createJob(t.db, { garageId: garage.id, carId: made.car.id, createdBy: owner.id });
  return made;
}

describe('ordering by the searched number (web/09)', () => {
  it('the website orders with the plate or chassis it searched, in any spelling', async () => {
    const { car, regNo } = await carWithJob();
    const { http } = await t.asUser(nextPhone(), 'web');
    const spaced = `${regNo.slice(0, 3)} ${regNo.slice(3)}`.toLowerCase();
    const res = await http.post('/v1/reports/orders').send({ number: spaced }).expect(201);
    expect(res.body.carId).toBe(car.id);
  });

  it('an unknown number is 404; carId and number together, or neither, is 400', async () => {
    const { car, regNo } = await carWithJob();
    const { http } = await t.asUser(nextPhone(), 'web');
    await http.post('/v1/reports/orders').send({ number: nextPlate() }).expect(404);
    await http.post('/v1/reports/orders').send({ number: regNo, carId: car.id }).expect(400);
    await http.post('/v1/reports/orders').send({}).expect(400);
  });
});

describe('pilot survey (web/09)', () => {
  it('a free report asks one of the test prices; the answer is stored once and counted', async () => {
    const { regNo } = await carWithJob();
    const { http } = await t.asUser(nextPhone(), 'web');
    const order = await http.post('/v1/reports/orders').send({ number: regNo }).expect(201);
    const id = order.body.id as string;

    const before = await http.get(`/v1/reports/${id}/survey`).expect(200);
    expect(before.body).toEqual({ ask: true, pricePkr: surveyPriceFor(id), answer: null });
    expect(SURVEY_PRICES_PKR).toContain(before.body.pricePkr);

    await http.post(`/v1/reports/${id}/survey`).send({ answer: 'yes' }).expect(200);
    await http.post(`/v1/reports/${id}/survey`).send({ answer: 'no' }).expect(409);
    const [row] = await t.db
      .select()
      .from(schema.reportSurveys)
      .where(eq(schema.reportSurveys.orderId, id));
    expect(row).toMatchObject({ answer: 'yes', pricePkr: surveyPriceFor(id) });

    const support = await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin');
    const today = new Date().toISOString().slice(0, 10);
    const stats = await support.http
      .get('/v1/admin/stats')
      .query({ from: today, to: today })
      .expect(200);
    const line = stats.body.survey.find(
      (s: { pricePkr: number }) => s.pricePkr === surveyPriceFor(id),
    );
    expect(line.answers).toBeGreaterThanOrEqual(1);
    expect(line.yes).toBeGreaterThanOrEqual(1);
  });

  it("paid reports aren't surveyed; someone else's order is 404; a bad answer is 400", async () => {
    REPORT_PRICING.Lahore = { paid: true, pricePkr: 1000 };
    const { regNo } = await carWithJob();
    const { http } = await t.asUser(nextPhone(), 'web');
    const order = await http.post('/v1/reports/orders').send({ number: regNo }).expect(201);
    const id = order.body.id as string;
    expect((await http.get(`/v1/reports/${id}/survey`).expect(200)).body.ask).toBe(false);
    await http.post(`/v1/reports/${id}/survey`).send({ answer: 'yes' }).expect(409);
    await http.post(`/v1/reports/${id}/survey`).send({ answer: 'perhaps' }).expect(400);
    const other = await t.asUser(nextPhone(), 'web');
    await other.http.get(`/v1/reports/${id}/survey`).expect(404);
  });
});
