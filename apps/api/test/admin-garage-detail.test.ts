import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { distanceKmBetween } from '../src/admin/garages.service';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
let opsId: string;
beforeAll(async () => {
  t = await startTestApp();
  const o = await createUser(t.db, { roles: ['ops'], name: 'Ops Person' });
  opsId = o.id;
  ops = (await t.asUser(o.phone, 'admin')).http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

const today = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
const reason = 'Visited the workshop, all checks fine';
const act = (http: Http, id: string, action: string, why = reason) =>
  http.post(`/v1/admin/garages/${id}/${action}`).send({ reason: why });
const emptyPush = { changes: {}, last_pulled_at: null };

describe('GET /v1/admin/garages/:id (admin/08)', () => {
  it('profile, owner, staff, activity, recent jobs, photo locations', async () => {
    const { garage, owner } = await createGarage(t.db, { name: 'Pin Motors' });
    // Pin in Lahore (Liberty Market).
    await t.db
      .update(schema.garages)
      .set({ lat: 31.5104, lng: 74.3416, address: 'Gulberg III' })
      .where(eq(schema.garages.id, garage.id));
    const mechanic = await createUser(t.db, { name: 'Mechanic' });
    await t.db
      .insert(schema.garageMembers)
      .values({ garageId: garage.id, userId: mechanic.id, role: 'mechanic' });
    const { car } = await createCar(t.db);
    const [job] = await t.db
      .insert(schema.jobs)
      .values({
        garageId: garage.id,
        carId: car.id,
        createdBy: owner.id,
        serviceDate: today(),
        odometerKm: 42_000,
        regNo: 'LEA1234',
        deviceCreatedAt: new Date(),
      })
      .returning();
    const photo = (lat: number, lng: number) => ({
      jobId: job!.id,
      kind: 'odometer' as const,
      storageKey: `jobs/${garage.id}/${job!.id}/${crypto.randomUUID()}.jpg`,
      takenAt: new Date(),
      lat,
      lng,
    });
    // One at the workshop, one in Karachi.
    await t.db.insert(schema.jobPhotos).values([photo(31.511, 74.342), photo(24.8607, 67.0011)]);

    const res = await support.get(`/v1/admin/garages/${garage.id}`).expect(200);
    const d = res.body;
    expect(d).toMatchObject({
      name: 'Pin Motors',
      address: 'Gulberg III',
      location: { lat: 31.5104, lng: 74.3416 },
      status: 'active',
      owner: { id: owner.id, phone: owner.phone },
      stats: {
        jobsTotal: 1,
        jobsLast7Days: 1,
        jobsLast30Days: 1,
        flaggedJobs: 0,
        lastJobDate: today(),
      },
      farPhotos: 1,
    });
    expect(d.staff.map((s: { role: string }) => s.role)).toEqual(['owner', 'mechanic']);
    expect(d.jobsPerDay).toHaveLength(30);
    expect(d.jobsPerDay.at(-1)).toEqual({ date: today(), jobs: 1 });
    expect(d.recentJobs[0]).toMatchObject({
      regNo: 'LEA1234',
      car: 'Toyota Corolla',
      odometerKm: 42_000,
    });
    const far = d.photoPoints.find((p: { far: boolean }) => p.far);
    expect(far.distanceKm).toBeGreaterThan(1000);
    expect(d.photoPoints.find((p: { far: boolean }) => !p.far).distanceKm).toBeLessThan(0.2);
    // Owner's TOTP secret or anything private is not in here.
    expect(JSON.stringify(d)).not.toMatch(/totp|secret/i);
  });

  it('404 for an unknown garage; 400 for a bad id', async () => {
    await ops.get(`/v1/admin/garages/${crypto.randomUUID()}`).expect(404);
    await ops.get('/v1/admin/garages/not-a-uuid').expect(400);
  });

  it('haversine: Lahore to Karachi is about 1,030 km', () => {
    const km = distanceKmBetween({ lat: 31.5204, lng: 74.3587 }, { lat: 24.8607, lng: 67.0011 });
    expect(km).toBeGreaterThan(1000);
    expect(km).toBeLessThan(1060);
  });
});

describe('approve, suspend, reactivate (admin/08)', () => {
  it('approval lets staff sync; suspension blocks it; each change is audited with the reason', async () => {
    const { garage, owner } = await createGarage(t.db, { status: 'pending' });
    const app = (await t.asUser(owner.phone)).http;
    expect((await app.post('/v1/sync/push').send(emptyPush).expect(403)).body.error.code).toBe(
      'GARAGE_PENDING',
    );

    const approved = await act(ops, garage.id, 'approve').expect(200);
    expect(approved.body).toMatchObject({ status: 'active', statusReason: reason });
    await app.post('/v1/sync/push').send(emptyPush).expect(200);

    const why = 'Fake odometer photos from another city';
    await act(ops, garage.id, 'suspend', why).expect(200);
    expect((await app.post('/v1/sync/push').send(emptyPush).expect(403)).body.error.code).toBe(
      'GARAGE_SUSPENDED',
    );
    const [row] = await t.db.select().from(schema.garages).where(eq(schema.garages.id, garage.id));
    expect(row).toMatchObject({ status: 'suspended', statusReason: why });
    expect(row!.statusChangedAt).toBeInstanceOf(Date);

    await act(ops, garage.id, 'reactivate', 'Owner explained, photos checked').expect(200);
    await app.post('/v1/sync/push').send(emptyPush).expect(200);

    const logs = await t.db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entity, 'garage'), eq(schema.auditLogs.entityId, garage.id)));
    const changes = logs.filter((l) => l.action !== 'garage.create');
    expect(changes.map((l) => l.action)).toEqual([
      'garage.approve',
      'garage.suspend',
      'garage.reactivate',
    ]);
    expect(changes[1]).toMatchObject({
      actorId: opsId,
      note: why,
      before: { status: 'active' },
      after: { status: 'suspended', statusReason: why },
    });
    const history = (await ops.get(`/v1/admin/garages/${garage.id}`).expect(200)).body.history;
    expect(history[0]).toMatchObject({ action: 'garage.reactivate', by: 'Ops Person' });
  });

  it('only allowed moves: 409 otherwise, and nothing is written', async () => {
    const { garage } = await createGarage(t.db, { status: 'active' });
    expect((await act(ops, garage.id, 'approve').expect(409)).body.error.details).toEqual({
      status: 'active',
    });
    await act(ops, garage.id, 'reactivate').expect(409);
    const logs = await t.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, garage.id));
    expect(logs).toHaveLength(0);
  });

  it('needs a reason, a known action, and garages.manage (support can only look)', async () => {
    const { garage } = await createGarage(t.db, { status: 'pending' });
    await act(ops, garage.id, 'approve', 'ok').expect(400);
    await act(ops, garage.id, 'delete').expect(400);
    await act(support, garage.id, 'approve').expect(403);
    await act(ops, crypto.randomUUID(), 'approve').expect(404);
  });
});
