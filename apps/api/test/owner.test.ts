import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createCar,
  createCustomer,
  createGarage,
  createJob,
  createUser,
  nextPhone,
} from './factories';
import { startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t?.close();
});

let chassisCount = 0;
/** A car with a chassis number and one approved job whose customer phone is `ownerPhone`. */
async function carServicedFor(ownerPhone: string) {
  const { garage, owner } = await createGarage(t.db);
  const customer = await createCustomer(t.db, garage.id, {
    name: 'Car Owner',
    phone: ownerPhone,
  });
  const { car, regNo } = await createCar(t.db);
  const chassisNo = `NZE141${String(++chassisCount).padStart(7, '0')}`;
  await t.db.update(schema.cars).set({ chassisNo }).where(eq(schema.cars.id, car.id));
  const job = await createJob(t.db, {
    garageId: garage.id,
    carId: car.id,
    createdBy: owner.id,
    customerId: customer.id,
    regNo,
  });
  return { carId: car.id, regNo, chassisNo, jobId: job.id };
}

describe('owner claim and disputes (api/20)', () => {
  it('an owner whose phone is on a job claims with the plate and sees the record', async () => {
    const phone = nextPhone();
    const car = await carServicedFor(phone);
    const owner = await t.asUser(phone, 'web');
    const res = await owner.http
      .post('/v1/owner/claim')
      .send({ plate: car.regNo.toLowerCase() })
      .expect(200);
    expect(res.body).toEqual({ carId: car.carId, method: 'phone', alreadyClaimed: false });

    const again = await owner.http.post('/v1/owner/claim').send({ plate: car.regNo }).expect(200);
    expect(again.body.alreadyClaimed).toBe(true);

    const cars = await owner.http.get('/v1/owner/cars').expect(200);
    expect(cars.body.cars).toEqual([
      expect.objectContaining({ carId: car.carId, method: 'phone', recordsUntil: null }),
    ]);
    const record = await owner.http.get(`/v1/owner/cars/${car.carId}`).expect(200);
    expect(record.body.report.services.map((s: { jobId: string }) => s.jobId)).toEqual([car.jobId]);
    expect(record.text).not.toContain('Car Owner');
    expect(record.text).not.toContain(phone);
  });

  it('only the plate is not enough; a wrong chassis is refused; the right chassis works', async () => {
    const car = await carServicedFor(nextPhone());
    const stranger = await t.asUser(nextPhone(), 'web');
    const plateOnly = await stranger.http
      .post('/v1/owner/claim')
      .send({ plate: car.regNo })
      .expect(403);
    expect(plateOnly.body.error.details).toEqual({ reason: 'not_verified' });
    await stranger.http
      .post('/v1/owner/claim')
      .send({ plate: car.regNo, chassisNo: 'NZE1419999999' })
      .expect(403);
    // An unknown car gets the same answer.
    await stranger.http.post('/v1/owner/claim').send({ plate: 'ZZZ-9999' }).expect(403);
    await stranger.http.get(`/v1/owner/cars/${car.carId}`).expect(404);

    const res = await stranger.http
      .post('/v1/owner/claim')
      .send({ chassisNo: car.chassisNo.toLowerCase() })
      .expect(200);
    expect(res.body.method).toBe('chassis');
  });

  it("a claimed owner can't see or dispute another car", async () => {
    const phone = nextPhone();
    const mine = await carServicedFor(phone);
    const other = await carServicedFor(nextPhone());
    const owner = await t.asUser(phone, 'web');
    await owner.http.post('/v1/owner/claim').send({ plate: mine.regNo }).expect(200);
    await owner.http.get(`/v1/owner/cars/${other.carId}`).expect(404);
    await owner.http
      .post('/v1/disputes')
      .send({ carId: other.carId, jobId: other.jobId, message: 'This is not right' })
      .expect(404);
    // A job of another car, on my car id, is refused too.
    await owner.http
      .post('/v1/disputes')
      .send({ carId: mine.carId, jobId: other.jobId, message: 'This is not right' })
      .expect(404);
  });

  it('a dispute is listed for the owner and appears in the admin disputes queue', async () => {
    const phone = nextPhone();
    const car = await carServicedFor(phone);
    const owner = await t.asUser(phone, 'web');
    await owner.http.post('/v1/owner/claim').send({ plate: car.regNo }).expect(200);
    const created = await owner.http
      .post('/v1/disputes')
      .send({ carId: car.carId, jobId: car.jobId, message: 'The mileage is wrong on this visit' })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'open', jobId: car.jobId });
    await owner.http
      .post('/v1/disputes')
      .send({ carId: car.carId, jobId: car.jobId, message: 'Again the same thing' })
      .expect(409);

    const mine = await owner.http.get('/v1/disputes').expect(200);
    expect(mine.body.disputes.map((d: { id: string }) => d.id)).toEqual([created.body.id]);

    const record = await owner.http.get(`/v1/owner/cars/${car.carId}`).expect(200);
    expect(record.body.report.services[0].underReview).toBe(true);

    const ops = await t.asUser((await createUser(t.db, { roles: ['ops'] })).phone, 'admin');
    const queue = await ops.http.get('/v1/admin/disputes').expect(200);
    expect(JSON.stringify(queue.body)).toContain(created.body.id);
  });

  it('after a new owner claims, the old owner sees records only up to that day', async () => {
    const phone = nextPhone();
    const car = await carServicedFor(phone);
    const first = await t.asUser(phone, 'web');
    await first.http.post('/v1/owner/claim').send({ plate: car.regNo }).expect(200);
    // The first owner claimed long ago; the new owner (by chassis) claims now.
    await t.db
      .update(schema.carClaims)
      .set({ claimedAt: new Date('2026-01-01T00:00:00Z') })
      .where(eq(schema.carClaims.carId, car.carId));
    const second = await t.asUser(nextPhone(), 'web');
    await second.http.post('/v1/owner/claim').send({ chassisNo: car.chassisNo }).expect(200);
    // A visit after the sale (the factory's job is dated 2026-11-20): only the new owner sees it.
    await t.db
      .update(schema.carClaims)
      .set({ claimedAt: new Date('2026-06-01T00:00:00Z') })
      .where(eq(schema.carClaims.userId, second.userId));

    const old = await first.http.get(`/v1/owner/cars/${car.carId}`).expect(200);
    expect(old.body.recordsUntil).toBe('2026-06-01');
    expect(old.body.report.services).toEqual([]);
    const now = await second.http.get(`/v1/owner/cars/${car.carId}`).expect(200);
    expect(now.body.recordsUntil).toBeNull();
    expect(now.body.report.services).toHaveLength(1);
  });

  it('the garage app cannot claim', async () => {
    const phone = nextPhone();
    const car = await carServicedFor(phone);
    const app = await t.asUser(phone, 'garage');
    await app.http.post('/v1/owner/claim').send({ plate: car.regNo }).expect(403);
  });
});
