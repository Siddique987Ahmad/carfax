import { schema } from '@carfax/db';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
let garage: Awaited<ReturnType<typeof createGarage>>;
let ownerApp: Http;
beforeAll(async () => {
  t = await startTestApp();
  ops = (await t.asUser((await createUser(t.db, { roles: ['ops'], name: 'Fixer' })).phone, 'admin'))
    .http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  garage = await createGarage(t.db, { name: 'Fix Motors' });
  ownerApp = (await t.asUser(garage.owner.phone)).http;
});
afterAll(async () => {
  await t?.close();
});

async function job(carId: string, date: string, km: number | null, status = 'approved' as const) {
  const [j] = await t.db
    .insert(schema.jobs)
    .values({
      garageId: garage.garage.id,
      carId,
      createdBy: garage.owner.id,
      serviceDate: date,
      odometerKm: km,
      odometerNotWorking: km === null,
      deviceCreatedAt: new Date(),
      status,
    })
    .returning();
  await t.db
    .insert(schema.jobItems)
    .values({ jobId: j!.id, workType: 'oil_change', labourPricePkr: 500 });
  return j!.id;
}
const detail = async (carId: string) =>
  (await support.get(`/v1/admin/cars/${carId}`).expect(200)).body;

describe('editing a car', () => {
  it('changes only allowed fields, keeps the old plate as history, and shows in the history', async () => {
    const { car } = await createCar(t.db, { plate: 'LEX1111' });
    const check = vi.spyOn(t.app.get(QueueService), 'enqueueCarCheck');
    const { body } = await ops
      .patch(`/v1/admin/cars/${car.id}`)
      .send({ note: 'Plate misread at the garage', regNo: 'lex-1112', model: 'Corolla Altis' })
      .expect(200);
    expect(body.changed.sort()).toEqual(['model', 'regNo']);
    expect(check).toHaveBeenCalledWith(car.id);

    const d = await detail(car.id);
    expect(
      d.registrations.map((r: { regNo: string; endedReason: string | null }) => [
        r.regNo,
        r.endedReason,
      ]),
    ).toEqual([
      ['LEX1112', null],
      ['LEX1111', 'correction'],
    ]);
    expect(d.editedFields.sort()).toEqual(['model', 'regNo']);
    expect(d.history[0]).toMatchObject({
      action: 'car.edit',
      note: 'Plate misread at the garage',
      before: { regNo: 'LEX1111', model: 'Corolla' },
      after: { regNo: 'LEX1112', model: 'Corolla Altis' },
      by: 'Fixer',
    });

    // Unknown fields are refused; so is a note-less or empty edit.
    await ops
      .patch(`/v1/admin/cars/${car.id}`)
      .send({ note: 'xxxxx', make: 'A', createdAt: 1 })
      .expect(400);
    await ops.patch(`/v1/admin/cars/${car.id}`).send({ make: 'Honda' }).expect(400);
    await ops
      .patch(`/v1/admin/cars/${car.id}`)
      .send({ note: 'same again', model: 'Corolla Altis' })
      .expect(400);
    await support
      .patch(`/v1/admin/cars/${car.id}`)
      .send({ note: 'support try', make: 'X' })
      .expect(403);
  });

  it('a plate or chassis another car has is refused with MERGE_INSTEAD and that car', async () => {
    const { car } = await createCar(t.db, { plate: 'MRG1000' });
    const { car: other } = await createCar(t.db, { plate: 'MRG2000' });
    await t.db
      .update(schema.cars)
      .set({ chassisNo: 'ABC1234567' })
      .where(eq(schema.cars.id, other.id));
    for (const change of [{ regNo: 'mrg 2000' }, { chassisNo: 'abc-1234567' }]) {
      const { body } = await ops
        .patch(`/v1/admin/cars/${car.id}`)
        .send({ note: 'Same car twice', ...change })
        .expect(409);
      expect(body.error).toMatchObject({ code: 'MERGE_INSTEAD', details: { carId: other.id } });
    }
  });
});

describe('editing a job', () => {
  it('a corrected reading is audited, shown to the garage, and the car is re-checked', async () => {
    const { car } = await createCar(t.db);
    const jobId = await job(car.id, '2026-11-01', 61_000);
    const check = vi.spyOn(t.app.get(QueueService), 'enqueueCarCheck');
    check.mockClear();
    const { body } = await ops
      .patch(`/v1/admin/jobs/${jobId}/fields`)
      .send({
        note: 'Reading was 86,100 on the photo',
        odometerKm: 86_100,
        items: [
          { workType: 'oil_change', partPricePkr: 2000, labourPricePkr: 500 },
          { workType: 'brakes' },
        ],
      })
      .expect(200);
    expect(body.changed.sort()).toEqual(['items', 'odometerKm']);
    expect(check).toHaveBeenCalledWith(car.id);

    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(row).toMatchObject({ odometerKm: 86_100, totalPkr: 2500 });
    const items = await t.db
      .select({ workType: schema.jobItems.workType })
      .from(schema.jobItems)
      .where(and(eq(schema.jobItems.jobId, jobId), isNull(schema.jobItems.deletedAt)));
    expect(items.map((i) => i.workType).sort()).toEqual(['brakes', 'oil_change']);

    const d = await detail(car.id);
    expect(d.jobs[0].editedFields.sort()).toEqual(['items', 'odometerKm']);
    expect(d.history[0]).toMatchObject({
      action: 'job.correct',
      entityId: jobId,
      before: { odometerKm: 61_000 },
      after: { odometerKm: 86_100 },
    });
    // The garage sees the note on its job (api/10).
    const mine = (await ownerApp.get(`/v1/jobs/${jobId}`).expect(200)).body;
    expect(mine.reviewNotes.map((n: { note: string }) => n.note)).toContain(
      'Reading was 86,100 on the photo',
    );

    await ops
      .patch(`/v1/admin/jobs/${jobId}/fields`)
      .send({ note: 'Future date', serviceDate: '2099-01-01' })
      .expect(400);
    await ops
      .patch(`/v1/admin/jobs/${jobId}/fields`)
      .send({ note: 'Not allowed', garageId: garage.garage.id })
      .expect(400);
  });
});

describe('garage correction requests', () => {
  async function request(proposed?: Record<string, unknown>) {
    const { car } = await createCar(t.db);
    const jobId = await job(car.id, '2026-11-02', 40_000);
    const { body } = await ownerApp
      .post(`/v1/jobs/${jobId}/correction-requests`)
      .send({ message: 'Typed 40,000 but it was 48,000', ...(proposed && { proposed }) })
      .expect(201);
    return { carId: car.id, jobId, id: body.id as string };
  }

  it('are listed oldest first; approving applies the proposal through the audited edit', async () => {
    const r = await request({ odometerKm: 48_000 });
    const list = (await support.get('/v1/admin/correction-requests').expect(200)).body;
    const item = list.items.find((i: { id: string }) => i.id === r.id);
    expect(item).toMatchObject({
      message: 'Typed 40,000 but it was 48,000',
      proposed: { odometerKm: 48_000 },
      garage: { name: 'Fix Motors' },
      job: { id: r.jobId, odometerKm: 40_000 },
    });

    await support.post(`/v1/admin/correction-requests/${r.id}/approve`).send({}).expect(403);
    const { body } = await ops
      .post(`/v1/admin/correction-requests/${r.id}/approve`)
      .send({})
      .expect(200);
    expect(body).toEqual({ status: 'approved', changed: ['odometerKm'] });
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, r.jobId));
    expect(row!.odometerKm).toBe(48_000);
    const d = await detail(r.carId);
    expect(d.history.map((h: { action: string }) => h.action)).toEqual(
      expect.arrayContaining(['job.correct', 'correction.approve']),
    );
    expect(d.history.find((h: { action: string }) => h.action === 'job.correct').note).toMatch(
      /garage’s request: Typed 40,000/,
    );
    // The garage's own view shows it decided.
    const mine = (await ownerApp.get(`/v1/jobs/${r.jobId}/correction-requests`).expect(200)).body;
    expect(mine[0]).toMatchObject({ status: 'approved', decisionNote: 'Fixed as you asked.' });
    await ops
      .post(`/v1/admin/correction-requests/${r.id}/reject`)
      .send({ note: 'too late' })
      .expect(409);
  });

  it('rejecting needs a reason and changes nothing', async () => {
    const r = await request({ odometerKm: 48_000 });
    await ops.post(`/v1/admin/correction-requests/${r.id}/reject`).send({}).expect(400);
    await ops
      .post(`/v1/admin/correction-requests/${r.id}/reject`)
      .send({ note: 'The photo shows 40,000' })
      .expect(200);
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, r.jobId));
    expect(row!.odometerKm).toBe(40_000);
    const rejected = (
      await support.get('/v1/admin/correction-requests').query({ status: 'rejected' }).expect(200)
    ).body;
    expect(rejected.items[0]).toMatchObject({ id: r.id, decisionNote: 'The photo shows 40,000' });
  });
});
