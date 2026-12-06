import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createCustomer, createGarage, nextPlate } from './factories';
import { startTestApp, type TestApp } from './harness';

let t: TestApp;
let garage: Awaited<ReturnType<typeof createGarage>>;
beforeAll(async () => {
  t = await startTestApp();
  garage = await createGarage(t.db, { name: 'Secret Motors' });
});
afterAll(async () => {
  await t?.close();
});

let ip = 0;
/** As a visitor: a fresh IP each time, so the search limit isn't what's tested here. */
const search = (q: string) =>
  request(t.app.getHttpServer())
    .get('/v1/public/search')
    .set('x-forwarded-for', `10.20.0.${++ip}`)
    .query({ q });

async function job(
  carId: string,
  date: string,
  status: 'approved' | 'flagged' = 'approved',
  excluded = false,
) {
  const customer = await createCustomer(t.db, garage.garage.id, { name: 'Bilal Customer' });
  await t.db.insert(schema.jobs).values({
    garageId: garage.garage.id,
    carId,
    createdBy: garage.owner.id,
    customerId: customer.id,
    serviceDate: date,
    odometerKm: 40_000,
    deviceCreatedAt: new Date(),
    status,
    excludedFromReports: excluded,
  });
}
const logged = async (query: string) =>
  t.db.select().from(schema.searches).where(eq(schema.searches.queryNormalised, query));

describe('public search (api/15)', () => {
  it('a plate with approved jobs shows make, model, year, a range and the latest year, in any spelling', async () => {
    const { car, regNo } = await createCar(t.db, { make: 'Honda', model: 'City' });
    for (const d of ['2023-02-01', '2024-05-01', '2025-08-01']) await job(car.id, d);
    const spaced = `${regNo.slice(0, 3).toLowerCase()} - ${regNo.slice(3)}`;
    const { body } = await search(spaced).expect(200);
    expect(body).toEqual({
      query: regNo,
      found: true,
      car: { make: 'Honda', model: 'City', year: 2018 },
      records: '3-5',
      latestRecordYear: 2025,
    });
    const [row] = await logged(regNo);
    expect(row).toMatchObject({ found: true, recordsCount: 3, matchedBy: 'plate', carId: car.id });
    expect(row!.ipHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a chassis number works too', async () => {
    const { car } = await createCar(t.db);
    const chassisNo = `NZE161${String(Date.now()).slice(-7)}`;
    await t.db.update(schema.cars).set({ chassisNo }).where(eq(schema.cars.id, car.id));
    await job(car.id, '2025-01-01');
    const { body } = await search(chassisNo.toLowerCase()).expect(200);
    expect(body).toMatchObject({ found: true, records: '1-2' });
  });

  it('only flagged or excluded jobs, or an unknown plate: "no records", and both are logged', async () => {
    const { car, regNo } = await createCar(t.db);
    await job(car.id, '2025-01-01', 'flagged');
    await job(car.id, '2025-02-01', 'approved', true);
    const empty = { found: false, car: null, records: null, latestRecordYear: null };
    expect((await search(regNo).expect(200)).body).toEqual({ query: regNo, ...empty });
    const unknown = nextPlate();
    expect((await search(unknown).expect(200)).body).toEqual({ query: unknown, ...empty });
    expect(await logged(regNo)).toEqual([
      expect.objectContaining({ found: false, recordsCount: 0, carId: car.id }),
    ]);
    expect(await logged(unknown)).toEqual([
      expect.objectContaining({ found: false, carId: null, matchedBy: null }),
    ]);
  });

  it('never shows garages, cities, dates or customers', async () => {
    const { car, regNo } = await createCar(t.db);
    await job(car.id, '2025-03-15');
    const { body } = await search(regNo).expect(200);
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/Secret Motors|Lahore|2025-03-15|garage|customer/i);
    expect(Object.keys(body).sort()).toEqual([
      'car',
      'found',
      'latestRecordYear',
      'query',
      'records',
    ]);
  });

  it('needs no sign-in; too short a query is refused and not logged', async () => {
    await search('ab').expect(400);
    expect(await logged('AB')).toEqual([]);
  });

  it('after 5 searches from one IP a human check is needed', async () => {
    const from = (token?: string) => {
      const r = request(t.app.getHttpServer())
        .get('/v1/public/search')
        .set('x-forwarded-for', '10.21.0.1')
        .query({ q: 'LEA1234' });
      return token ? r.set('x-turnstile-token', token) : r;
    };
    for (let i = 0; i < 5; i++) await from().expect(200);
    expect((await from().expect(403)).body.error.details).toEqual({ reason: 'human_check' });
    await from('token').expect(200);
  });

  it('a script making 100 searches a minute is blocked after 20, even with a human-check token (web/07)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 100; i++) {
      const res = await request(t.app.getHttpServer())
        .get('/v1/public/search')
        .set('x-forwarded-for', '10.21.0.2')
        .set('x-turnstile-token', 'token')
        .query({ q: nextPlate() });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(20);
    expect(statuses.slice(20).every((s) => s === 429)).toBe(true);
  });

  it('unknown numbers create no car rows (web/07)', async () => {
    const before = await t.db.$count(schema.cars);
    for (const q of [nextPlate(), 'NZE1619999999']) await search(q).expect(200);
    expect(await t.db.$count(schema.cars)).toBe(before);
  });
});
