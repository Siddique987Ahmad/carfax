import { countReportRecords, schema, withSystem } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
let garage: Awaited<ReturnType<typeof createGarage>>;
beforeAll(async () => {
  t = await startTestApp();
  ops = (
    await t.asUser((await createUser(t.db, { roles: ['ops'], name: 'Merger' })).phone, 'admin')
  ).http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  garage = await createGarage(t.db, { name: 'Merge Motors' });
});
afterAll(async () => {
  await t?.close();
});

async function job(carId: string, date: string, km: number) {
  const [j] = await t.db
    .insert(schema.jobs)
    .values({
      garageId: garage.garage.id,
      carId,
      createdBy: garage.owner.id,
      serviceDate: date,
      odometerKm: km,
      deviceCreatedAt: new Date(),
      status: 'approved',
    })
    .returning();
  return j!.id;
}
/** Everything about a car that a merge touches, to compare before and after an undo. */
async function snapshot(carId: string) {
  const [car] = await t.db.select().from(schema.cars).where(eq(schema.cars.id, carId));
  const regs = await t.db
    .select({
      id: schema.carRegistrations.id,
      regNo: schema.carRegistrations.regNo,
      validTo: schema.carRegistrations.validTo,
      endedReason: schema.carRegistrations.endedReason,
    })
    .from(schema.carRegistrations)
    .where(eq(schema.carRegistrations.carId, carId));
  const jobs = await t.db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.carId, carId));
  const orders = await t.db
    .select({ id: schema.reportOrders.id })
    .from(schema.reportOrders)
    .where(eq(schema.reportOrders.carId, carId));
  const { updatedAt: _u, ...rest } = car!;
  return {
    car: rest,
    regs: regs.sort((a, b) => a.id.localeCompare(b.id)),
    jobs: jobs.map((j) => j.id).sort(),
    orders: orders.map((o) => o.id).sort(),
  };
}
const search = async (q: string) =>
  (await support.get('/v1/admin/cars').query({ q }).expect(200)).body.items as {
    carId: string;
    match: { current: boolean };
  }[];

describe('merging two cars', () => {
  it('moves jobs, plates and orders; both plates find the kept car; undo restores exactly', async () => {
    const { car: keep } = await createCar(t.db, { plate: 'LEA7001' });
    const { car: gone } = await createCar(t.db, { plate: 'LEA7OO1' });
    await t.db
      .update(schema.cars)
      .set({ make: null, chassisNo: 'NZE1617654321' })
      .where(eq(schema.cars.id, gone.id));
    await t.db.update(schema.cars).set({ make: null }).where(eq(schema.cars.id, keep.id));
    await t.db.update(schema.cars).set({ make: 'Toyota' }).where(eq(schema.cars.id, gone.id));
    await job(keep.id, '2026-01-01', 10_000);
    const goneJob = await job(gone.id, '2026-02-01', 15_000);
    const [order] = await t.db
      .insert(schema.reportOrders)
      .values({ carId: gone.id })
      .returning({ id: schema.reportOrders.id });
    const before = { keep: await snapshot(keep.id), gone: await snapshot(gone.id) };

    const check = vi.spyOn(t.app.get(QueueService), 'enqueueCarCheck');
    await support
      .post('/v1/admin/cars/merge')
      .send({ keepId: keep.id, mergeId: gone.id, note: 'Same Corolla' })
      .expect(403);
    const { body } = await ops
      .post('/v1/admin/cars/merge')
      .send({ keepId: keep.id, mergeId: gone.id, note: 'Same Corolla, plate typed twice' })
      .expect(200);
    expect(body).toMatchObject({ keepId: keep.id, moved: { jobs: 1, reportOrders: 1 } });
    expect(check).toHaveBeenCalledWith(keep.id);

    // Either plate (and the moved chassis) finds the kept car, with every job.
    for (const q of ['LEA7001', 'LEA7OO1', 'NZE1617654321']) {
      const hits = await search(q);
      expect(hits[0]!.carId).toBe(keep.id);
    }
    const detail = (await support.get(`/v1/admin/cars/${keep.id}`).expect(200)).body;
    expect(detail.jobs.map((j: { id: string }) => j.id)).toContain(goneJob);
    expect(detail).toMatchObject({ make: 'Toyota', chassisNo: 'NZE1617654321' });
    expect(
      detail.registrations.map((r: { regNo: string; to: string | null }) => [
        r.regNo,
        r.to === null,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['LEA7001', true],
        ['LEA7OO1', false],
      ]),
    );
    const merge = detail.history.find((h: { action: string }) => h.action === 'car.merge');
    expect(merge).toMatchObject({ undoable: true, by: 'Merger', id: body.auditId });
    // The old report order moved with it; a report for the merged car's id covers everything.
    const [o] = await t.db
      .select()
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, order!.id));
    expect(o!.carId).toBe(keep.id);
    expect(await withSystem(t.db, (tx) => countReportRecords(tx, gone.id))).toBe(2);
    // The merged car's own page points to the kept one.
    const old = (await support.get(`/v1/admin/cars/${gone.id}`).expect(200)).body;
    expect(old.mergedInto.id).toBe(keep.id);

    // Undo puts both cars back exactly; a second undo is refused.
    await ops
      .post(`/v1/admin/cars/merge/${body.auditId}/undo`)
      .send({ note: 'Different cars after all' })
      .expect(200);
    expect({ keep: await snapshot(keep.id), gone: await snapshot(gone.id) }).toEqual(before);
    await ops
      .post(`/v1/admin/cars/merge/${body.auditId}/undo`)
      .send({ note: 'again please' })
      .expect(409);
    const after = (await support.get(`/v1/admin/cars/${keep.id}`).expect(200)).body;
    expect(after.history.find((h: { action: string }) => h.action === 'car.merge').undoable).toBe(
      false,
    );
  });

  it('refuses different chassis numbers, a car merged twice, and the same car', async () => {
    const { car: a } = await createCar(t.db);
    const { car: b } = await createCar(t.db);
    const { car: c } = await createCar(t.db);
    await t.db.update(schema.cars).set({ chassisNo: 'AAA1111111' }).where(eq(schema.cars.id, a.id));
    await t.db.update(schema.cars).set({ chassisNo: 'BBB2222222' }).where(eq(schema.cars.id, b.id));
    const send = (keepId: string, mergeId: string) =>
      ops.post('/v1/admin/cars/merge').send({ keepId, mergeId, note: 'try merging' });
    await send(a.id, b.id).expect(409);
    await send(a.id, a.id).expect(400);
    await send(a.id, c.id).expect(200);
    await send(b.id, c.id).expect(409);
  });
});

describe('duplicate suggestions', () => {
  it('lists sync pairs and plates one character apart; dismissing hides a pair', async () => {
    const { car: x } = await createCar(t.db, { plate: 'KHI4455', make: 'Suzuki', model: 'Alto' });
    const { car: y } = await createCar(t.db, { plate: 'KHI4456', make: 'suzuki', model: 'Alto' });
    const { car: z } = await createCar(t.db, { plate: 'KHI4457', make: 'Honda', model: 'City' });
    const { car: p } = await createCar(t.db, { plate: 'PSH1000' });
    const { car: q } = await createCar(t.db, { plate: 'ISB9000' });
    await t.db
      .insert(schema.carDuplicateCandidates)
      .values({ carId: p.id, otherCarId: q.id, reason: 'plate_and_chassis_disagree' });

    const pairs = async () =>
      (
        (await support.get('/v1/admin/cars/duplicates').expect(200)).body.items as {
          reason: string;
          a: { id: string };
          b: { id: string };
        }[]
      ).map((i) => [i.reason, [i.a.id, i.b.id].sort().join()]);
    const list = await pairs();
    expect(list).toContainEqual(['plate_one_character_apart', [x.id, y.id].sort().join()]);
    expect(list).toContainEqual(['plate_and_chassis_disagree', [p.id, q.id].sort().join()]);
    // Different make: not suggested.
    expect(list.some(([, ids]) => ids!.includes(z.id))).toBe(false);

    await ops
      .post('/v1/admin/cars/duplicates/dismiss')
      .send({ carId: x.id, otherCarId: y.id, note: 'Two different Altos' })
      .expect(204);
    await ops
      .post('/v1/admin/cars/merge')
      .send({ keepId: p.id, mergeId: q.id, note: 'Sync made two' })
      .expect(200);
    const after = await pairs();
    expect(after.some(([, ids]) => ids!.includes(x.id) || ids!.includes(p.id))).toBe(false);
    const [candidate] = await t.db
      .select()
      .from(schema.carDuplicateCandidates)
      .where(eq(schema.carDuplicateCandidates.carId, p.id));
    expect(candidate!.resolvedAt).not.toBeNull();
  });
});
