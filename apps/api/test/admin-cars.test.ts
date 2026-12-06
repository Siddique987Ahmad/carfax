import { countReportRecords, schema, withSystem } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createCustomer, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let support: Http;
let garage: Awaited<ReturnType<typeof createGarage>>;
beforeAll(async () => {
  t = await startTestApp();
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  garage = await createGarage(t.db, { name: 'Search Motors' });
});
afterAll(async () => {
  await t?.close();
});

const search = (q: string) =>
  support
    .get('/v1/admin/cars')
    .query({ q })
    .expect(200)
    .then(
      (r) =>
        r.body as { query: string; items: { carId: string; match: Record<string, unknown> }[] },
    );

async function job(
  carId: string,
  date: string,
  km: number,
  status: 'approved' | 'flagged' | 'rejected' | 'submitted',
  extra: Partial<typeof schema.jobs.$inferInsert> = {},
) {
  const [j] = await t.db
    .insert(schema.jobs)
    .values({
      garageId: garage.garage.id,
      carId,
      createdBy: garage.owner.id,
      serviceDate: date,
      odometerKm: km,
      deviceCreatedAt: new Date(),
      status,
      ...extra,
    })
    .returning();
  return j!.id;
}

describe('car search', () => {
  it('different spellings of the same plate find the same car, current and past plates', async () => {
    const { car } = await createCar(t.db, { plate: 'LEA1234' });
    for (const q of ['LEA-1234', 'lea 1234', 'Lea.1234', 'LEA–۱۲۳۴']) {
      const { query, items } = await search(q);
      expect(query).toBe('LEA1234');
      expect(items[0]).toMatchObject({ carId: car.id, match: { kind: 'plate', current: true } });
    }
    // The plate moves to another car: the search shows who has it now and who had it before.
    const { car: other } = await createCar(t.db, { plate: 'RIX5000' });
    await t.db.transaction(async (tx) => {
      await tx
        .update(schema.carRegistrations)
        .set({ validTo: new Date(), endedReason: 'plate_moved' })
        .where(eq(schema.carRegistrations.carId, car.id));
      await tx
        .update(schema.carRegistrations)
        .set({ validTo: new Date(), endedReason: 'plate_moved' })
        .where(eq(schema.carRegistrations.carId, other.id));
      await tx.insert(schema.carRegistrations).values([
        { carId: other.id, regNo: 'LEA1234' },
        { carId: car.id, regNo: 'LEB9999' },
      ]);
    });
    const { items } = await search('lea1234');
    expect(items.map((i) => [i.carId, i.match.current])).toEqual([
      [other.id, true],
      [car.id, false],
    ]);
  });

  it('partial plates and chassis numbers match; too short a search returns nothing', async () => {
    const { car } = await createCar(t.db, { plate: 'KHI7788' });
    await t.db
      .update(schema.cars)
      .set({ chassisNo: 'NZE1610123456' })
      .where(eq(schema.cars.id, car.id));
    expect((await search('khi-77')).items.map((i) => i.carId)).toContain(car.id);
    expect((await search('nze161-0123')).items[0]).toMatchObject({
      carId: car.id,
      match: { kind: 'chassis' },
    });
    expect(await search('kh')).toEqual({ query: 'KH', items: [] });
    // `%` and `_` are not wildcards for the user.
    expect((await search('%%%')).items).toEqual([]);
  });
});

describe('car detail', () => {
  it('lists every job; inReport matches the report builder; merged duplicates included', async () => {
    const { car } = await createCar(t.db, { plate: 'LHR4321' });
    const { car: dup } = await createCar(t.db, { plate: 'LHR4322' });
    const approved = await job(car.id, '2026-01-10', 20_000, 'approved');
    const flagged = await job(car.id, '2026-03-10', 18_000, 'flagged');
    await t.db.insert(schema.jobFlags).values({ jobId: flagged, code: 'MILEAGE_DROP' });
    const rejected = await job(car.id, '2026-04-10', 1_000, 'rejected');
    const excluded = await job(car.id, '2026-05-10', 30_000, 'approved', {
      excludedFromReports: true,
    });
    const fromDup = await job(dup.id, '2026-06-10', 35_000, 'approved');
    await t.db.update(schema.cars).set({ mergedIntoId: car.id }).where(eq(schema.cars.id, dup.id));

    const { body } = await support.get(`/v1/admin/cars/${car.id}`).expect(200);
    const byId = Object.fromEntries(
      (body.jobs as { id: string; inReport: boolean; status: string; openFlags: string[] }[]).map(
        (j) => [j.id, j],
      ),
    );
    expect(Object.keys(byId)).toHaveLength(5);
    expect(byId[approved]!.inReport).toBe(true);
    expect(byId[fromDup]!.inReport).toBe(true);
    expect(byId[flagged]).toMatchObject({ inReport: false, openFlags: ['MILEAGE_DROP'] });
    expect(byId[rejected]!.inReport).toBe(false);
    expect(byId[excluded]!.inReport).toBe(false);
    const reportCount = await withSystem(t.db, (tx) => countReportRecords(tx, car.id));
    expect(Object.values(byId).filter((j) => j.inReport)).toHaveLength(reportCount);
    expect(body.mergedCars).toEqual([{ id: dup.id, regNo: 'LHR4322', chassisNo: null }]);
    expect(body.registrations.map((r: { regNo: string }) => r.regNo).sort()).toEqual([
      'LHR4321',
      'LHR4322',
    ]);

    // The duplicate's own page points to the car it became and shows only its own jobs.
    const dupPage = (await support.get(`/v1/admin/cars/${dup.id}`).expect(200)).body;
    expect(dupPage.mergedInto).toEqual({ id: car.id, regNo: 'LHR4321' });
    expect(dupPage.jobs.map((j: { id: string }) => j.id)).toEqual([fromDup]);
  });

  it('no customer names, phones or job notes in search or detail', async () => {
    const { car } = await createCar(t.db, { plate: 'ISB2468' });
    const customer = await createCustomer(t.db, garage.garage.id, {
      name: 'Private Person',
      phone: '+923331234567',
    });
    await job(car.id, '2026-02-02', 10_000, 'approved', {
      customerId: customer.id,
      notes: 'call Private Person',
    });
    const text = [
      JSON.stringify((await support.get(`/v1/admin/cars/${car.id}`).expect(200)).body),
      JSON.stringify(await search('ISB2468')),
    ].join();
    expect(text).not.toMatch(/Private Person|3331234567|customer/i);
  });

  it('404 for an unknown car; garage users are refused', async () => {
    await support.get('/v1/admin/cars/00000000-0000-4000-8000-000000000000').expect(404);
    const owner = (await t.asUser(garage.owner.phone)).http;
    await owner.get('/v1/admin/cars').query({ q: 'LEA1234' }).expect(403);
  });
});
