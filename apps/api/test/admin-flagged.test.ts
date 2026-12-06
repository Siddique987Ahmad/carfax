import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let support: Http;
beforeAll(async () => {
  t = await startTestApp();
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

const HOUR = 3_600_000;
async function flaggedJob(
  garage: Awaited<ReturnType<typeof createGarage>>,
  flags: { code: string; hoursAgo: number; resolved?: boolean }[],
  status: 'flagged' | 'approved' = 'flagged',
) {
  const { car } = await createCar(t.db);
  const [job] = await t.db
    .insert(schema.jobs)
    .values({
      garageId: garage.garage.id,
      carId: car.id,
      createdBy: garage.owner.id,
      serviceDate: '2026-12-01',
      odometerKm: 50_000,
      regNo: 'LEB4321',
      deviceCreatedAt: new Date(),
      status,
    })
    .returning();
  for (const f of flags) {
    await t.db.insert(schema.jobFlags).values({
      jobId: job!.id,
      code: f.code,
      createdAt: new Date(Date.now() - f.hoursAgo * HOUR),
      ...(f.resolved ? { resolvedAt: new Date() } : {}),
    });
  }
  return job!.id;
}

describe('flagged jobs queue (admin/09)', () => {
  it('lists flagged jobs oldest first, with their open flags, car and garage', async () => {
    const lahore = await createGarage(t.db, { name: 'Queue Motors' });
    const karachi = await createGarage(t.db, { name: 'Port Motors' });
    await t.db
      .update(schema.garages)
      .set({ city: 'Karachi' })
      .where(eq(schema.garages.id, karachi.garage.id));

    const newer = await flaggedJob(lahore, [{ code: 'NO_PHOTO', hoursAgo: 2 }]);
    const oldest = await flaggedJob(lahore, [
      { code: 'MILEAGE_DROP', hoursAgo: 50 },
      { code: 'OCR_MISMATCH', hoursAgo: 3 },
      { code: 'NO_PHOTO', hoursAgo: 60, resolved: true },
    ]);
    const inKarachi = await flaggedJob(karachi, [{ code: 'MILEAGE_DROP', hoursAgo: 10 }]);
    await flaggedJob(lahore, [{ code: 'NO_PHOTO', hoursAgo: 1, resolved: true }], 'approved');

    const res = await support.get('/v1/admin/jobs/flagged').expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.map((j: { id: string }) => j.id)).toEqual([oldest, inKarachi, newer]);
    const first = res.body.items[0];
    expect(first).toMatchObject({
      regNo: 'LEB4321',
      odometerKm: 50_000,
      car: { name: 'Toyota Corolla', year: 2018 },
      garage: { id: lahore.garage.id, name: 'Queue Motors', city: 'Lahore' },
      // The resolved NO_PHOTO isn't shown; the wait counts from the oldest open flag.
      codes: ['MILEAGE_DROP', 'OCR_MISMATCH'],
    });
    const waitedHours = (Date.now() - Date.parse(first.flaggedAt)) / HOUR;
    expect(Math.round(waitedHours)).toBe(50);

    const byCode = await support.get('/v1/admin/jobs/flagged').query({ code: 'MILEAGE_DROP' });
    expect(byCode.body.items.map((j: { id: string }) => j.id)).toEqual([oldest, inKarachi]);
    const byCity = await support.get('/v1/admin/jobs/flagged').query({ city: 'Karachi' });
    expect(byCity.body.items.map((j: { id: string }) => j.id)).toEqual([inKarachi]);
    const byGarage = await support
      .get('/v1/admin/jobs/flagged')
      .query({ garageId: lahore.garage.id, code: 'NO_PHOTO' });
    expect(byGarage.body.items.map((j: { id: string }) => j.id)).toEqual([newer]);
  });

  it('counts match the list: in all and per code, with garage and city filters', async () => {
    const counts = (await support.get('/v1/admin/jobs/flagged/counts').expect(200)).body;
    expect(counts).toEqual({
      total: 3,
      byCode: {
        MILEAGE_DROP: 2,
        NO_PHOTO: 1,
        OCR_MISMATCH: 1,
        MANY_JOBS_SHORT_TIME: 0,
        FAR_FROM_GARAGE: 0,
        PHOTO_METADATA_MISMATCH: 0,
      },
    });
    for (const [code, n] of Object.entries(counts.byCode)) {
      const list = await support.get('/v1/admin/jobs/flagged').query({ code });
      expect(list.body.total, code).toBe(n);
    }
    const karachi = (
      await support.get('/v1/admin/jobs/flagged/counts').query({ city: 'Karachi' }).expect(200)
    ).body;
    expect(karachi).toMatchObject({ total: 1, byCode: { MILEAGE_DROP: 1, NO_PHOTO: 0 } });
  });

  it('pages', async () => {
    const page = await support.get('/v1/admin/jobs/flagged').query({ pageSize: 2, page: 2 });
    expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.body.items).toHaveLength(1);
    const beyond = await support.get('/v1/admin/jobs/flagged').query({ pageSize: 2, page: 5 });
    expect(beyond.body).toMatchObject({ total: 3, items: [] });
  });

  it('refuses unknown codes and anyone who is not a team member', async () => {
    await support.get('/v1/admin/jobs/flagged').query({ code: 'WHATEVER' }).expect(400);
    const owner = await t.asUser((await createGarage(t.db)).owner.phone);
    await owner.http.get('/v1/admin/jobs/flagged').expect(403);
    await owner.http.get('/v1/admin/jobs/flagged/counts').expect(403);
  });
});
