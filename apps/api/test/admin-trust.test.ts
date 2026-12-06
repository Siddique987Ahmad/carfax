import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
beforeAll(async () => {
  t = await startTestApp();
  ops = (
    await t.asUser((await createUser(t.db, { roles: ['ops'], name: 'Visitor' })).phone, 'admin')
  ).http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

/** A garage with `n` approved jobs, the first `flagged` of them flagged. */
async function garageWith(name: string, n: number, flagged: number) {
  const g = await createGarage(t.db, { name });
  await t.db
    .update(schema.garages)
    .set({ status: 'active' })
    .where(eq(schema.garages.id, g.garage.id));
  const { car } = await createCar(t.db);
  for (let i = 0; i < n; i++) {
    const [j] = await t.db
      .insert(schema.jobs)
      .values({
        garageId: g.garage.id,
        carId: i < 2 ? car.id : (await createCar(t.db)).car.id,
        createdBy: g.owner.id,
        serviceDate: '2026-11-20',
        odometerKm: null,
        odometerNotWorking: true,
        deviceCreatedAt: new Date(),
        status: i < flagged ? 'flagged' : 'approved',
      })
      .returning();
    if (i < flagged)
      await t.db.insert(schema.jobFlags).values({ jobId: j!.id, code: 'MILEAGE_DROP' });
  }
  return { garageId: g.garage.id, carId: car.id };
}

describe('risk list (admin/15)', () => {
  it('a garage with many flags is at the top with readable reasons', async () => {
    const bad = await garageWith('Shady Motors', 13, 5);
    await garageWith('Honest Motors', 13, 0);
    const { body } = await support.get('/v1/admin/garages/risk').expect(200);
    expect(body.items[0]).toMatchObject({ id: bad.garageId, name: 'Shady Motors' });
    expect(body.items[0].score).toBeLessThan(100);
    expect(body.items[0].reasons[0].text).toBe('38% of jobs flagged in 30 days');
    const honest = body.items.find((g: { name: string }) => g.name === 'Honest Motors');
    expect(honest).toMatchObject({ score: 100, reasons: [] });
  });
});

describe('spot-checks and report exclusion (admin/15)', () => {
  it('a visit is logged and shows on the garage; support can’t log one', async () => {
    const { garageId } = await garageWith('Visit Motors', 2, 0);
    const visit = {
      visitedAt: '2026-12-01T09:00:00.000Z',
      result: 'issues',
      notes: 'No photos taken',
    };
    await support.post(`/v1/admin/garages/${garageId}/spot-checks`).send(visit).expect(403);
    await ops.post(`/v1/admin/garages/${garageId}/spot-checks`).send(visit).expect(201);
    const trust = (await support.get(`/v1/admin/garages/${garageId}/trust`).expect(200)).body;
    expect(trust.spotChecks).toEqual([
      expect.objectContaining({ result: 'issues', notes: 'No photos taken', by: 'Visitor' }),
    ]);
    await ops
      .post(`/v1/admin/garages/${garageId}/spot-checks`)
      .send({ ...visit, visitedAt: '2099-01-01T00:00:00.000Z' })
      .expect(400);
  });

  it('removing suspends the garage; excluded jobs leave the report preview, and can come back', async () => {
    const { garageId, carId } = await garageWith('Gone Motors', 4, 0);
    const preview = async () =>
      (await support.get(`/v1/admin/cars/${carId}`).expect(200)).body.jobs.filter(
        (j: { inReport: boolean }) => j.inReport,
      ).length;
    expect(await preview()).toBe(2);

    const removed = {
      visitedAt: '2026-12-02T09:00:00.000Z',
      result: 'removed',
      notes: 'Fake jobs',
    };
    await ops.post(`/v1/admin/garages/${garageId}/spot-checks`).send(removed).expect(400);
    await ops
      .post(`/v1/admin/garages/${garageId}/spot-checks`)
      .send({ ...removed, excludeJobs: true })
      .expect(201);
    const [g] = await t.db.select().from(schema.garages).where(eq(schema.garages.id, garageId));
    expect(g).toMatchObject({
      status: 'suspended',
      statusReason: 'Removed after a spot-check: Fake jobs',
    });
    expect(await preview()).toBe(0);
    expect(
      (await support.get(`/v1/admin/garages/${garageId}/trust`).expect(200)).body,
    ).toMatchObject({
      excludedJobs: 4,
    });

    const { body } = await ops
      .post(`/v1/admin/garages/${garageId}/report-exclusion`)
      .send({ exclude: false, reason: 'Jobs checked one by one, real' })
      .expect(200);
    expect(body).toEqual({ jobs: 4 });
    expect(await preview()).toBe(2);
    const actions = (
      await t.db
        .select({ action: schema.auditLogs.action })
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.entityId, garageId))
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'garage.spot_check',
        'garage.suspend',
        'garage.exclude_jobs',
        'garage.include_jobs',
      ]),
    );
  });
});
