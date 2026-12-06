import { countReportRecords, schema, withSystem } from '@carfax/db';
import { QUEUES } from '@carfax/queue';
import { recordCountRange, type ReportSnapshot } from '@carfax/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOrderReport, buildReportSnapshot, ordersToBuild } from '../src/reports/build';
import { startWorkerTest, until, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

/** An approved job with its work lines. */
async function visit(
  carId: string,
  date: string,
  km: number | null,
  work: string[],
  status: 'approved' | 'submitted' | 'rejected' = 'approved',
) {
  const id = await w.job(carId, date, km, { status, photo: 'none' });
  if (work.length)
    await w.owner.insert(schema.jobItems).values(work.map((workType) => ({ jobId: id, workType })));
  return id;
}
const order = async (
  carId: string,
  opts: { pricePkr?: number; status?: 'pending' | 'paid' } = {},
) =>
  (
    await w.owner
      .insert(schema.reportOrders)
      .values({ carId, buyerPhone: '+923009998877', ...opts })
      .returning()
  )[0]!;
const snapshotOf = async (orderId: string) =>
  (await w.owner.select().from(schema.reportOrders).where(eq(schema.reportOrders.id, orderId)))[0]!;
const build = (carId: string) =>
  withSystem(w.deps.db, (tx) => buildReportSnapshot(tx, carId)) as Promise<ReportSnapshot>;

describe('a report order', () => {
  it('a free order gets its snapshot through the queue, within seconds', async () => {
    const carId = await w.car();
    await visit(carId, '2025-01-10', 40_000, ['oil_change']);
    await visit(carId, '2025-07-02', 48_500, ['oil_change', 'brakes']);
    const o = await order(carId);
    await w.queues.enqueue(QUEUES.reports, 'build', { orderId: o.id }, { jobId: o.id });
    const built = await until(async () => {
      const row = await snapshotOf(o.id);
      return row.builtAt ? row : undefined;
    });
    expect(built.reportSnapshot).toMatchObject({
      version: 1,
      car: { make: 'Toyota', model: 'Corolla', regNo: expect.stringMatching(/^FLG\d{4}$/) },
      summary: {
        records: 2,
        firstDate: '2025-01-10',
        lastDate: '2025-07-02',
        lastOdometerKm: 48_500,
        rollbacks: 0,
        bodyWork: 0,
        underReview: 0,
      },
      mileage: [
        { date: '2025-01-10', km: 40_000 },
        { date: '2025-07-02', km: 48_500 },
      ],
      rollbacks: [],
    });
    expect(built.reportSnapshot!.services[1]).toMatchObject({
      workTypes: ['brakes', 'oil_change'],
      city: 'Lahore',
      garage: null, // the garage didn't choose to show its name
      bodyWork: false,
      underReview: false,
    });
  });

  it('is built once: later records and edits to the car do not change it', async () => {
    const carId = await w.car();
    await visit(carId, '2025-03-01', 30_000, ['oil_change']);
    const o = await order(carId);
    expect(await buildOrderReport(w.deps.db, o.id)).toEqual({ status: 'built', records: 1 });
    const before = (await snapshotOf(o.id)).reportSnapshot;

    await visit(carId, '2025-09-01', 39_000, ['tuning']);
    await w.owner
      .update(schema.cars)
      .set({ model: 'Corolla Altis' })
      .where(eq(schema.cars.id, carId));
    expect(await buildOrderReport(w.deps.db, o.id)).toEqual({
      status: 'skipped',
      reason: 'already_built',
    });
    expect((await snapshotOf(o.id)).reportSnapshot).toEqual(before);
    // A new order sees the new record.
    expect((await build(carId)).summary.records).toBe(2);
  });

  it('an unpaid order is not built; the sweeper builds missed free and paid ones', async () => {
    const carId = await w.car();
    const unpaid = await order(carId, { pricePkr: 500 });
    const paid = await order(carId, { pricePkr: 500, status: 'paid' });
    const free = await order(carId);
    expect(await buildOrderReport(w.deps.db, unpaid.id)).toEqual({
      status: 'skipped',
      reason: 'not_ready',
    });
    await w.owner
      .update(schema.reportOrders)
      .set({ createdAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.reportOrders.carId, carId));
    const found = await ordersToBuild(w.deps.db);
    expect(found).toEqual(expect.arrayContaining([paid.id, free.id]));
    expect(found).not.toContain(unpaid.id);
    await w.queues.enqueue(QUEUES.reports, 'sweep', {}, { jobId: 'report-sweep-test' });
    await until(async () => (await snapshotOf(paid.id)).builtAt);
    await until(async () => (await snapshotOf(free.id)).builtAt);
  });
});

describe('what a report shows', () => {
  it('only approved records that ops did not exclude', async () => {
    const carId = await w.car();
    const shown = await visit(carId, '2025-01-01', 10_000, ['oil_change']);
    await visit(carId, '2025-02-01', 11_000, ['brakes'], 'submitted');
    await visit(carId, '2025-03-01', 12_000, ['brakes'], 'rejected');
    const flagged = await visit(carId, '2025-04-01', 13_000, ['engine'], 'submitted');
    await w.owner.update(schema.jobs).set({ status: 'flagged' }).where(eq(schema.jobs.id, flagged));
    const excluded = await visit(carId, '2025-05-01', 14_000, ['ac']);
    await w.owner
      .update(schema.jobs)
      .set({ excludedFromReports: true })
      .where(eq(schema.jobs.id, excluded));
    const report = await build(carId);
    expect(report.services.map((s) => s.jobId)).toEqual([shown]);
    // The free preview counts with the same rule, and shows only a range (web/07).
    const count = await withSystem(w.deps.db, (tx) => countReportRecords(tx, carId));
    expect(count).toBe(1);
    expect(recordCountRange(count)).toBe('1-2');
  });

  it('warns about a reading lower than an earlier one, and marks body work', async () => {
    const carId = await w.car();
    await visit(carId, '2024-01-01', 50_000, ['oil_change']);
    await visit(carId, '2024-06-01', 80_000, ['denting_painting']);
    await visit(carId, '2024-09-01', null, ['electrical']); // odometer not working: no reading
    await visit(carId, '2025-01-01', 60_000, ['oil_change']);
    const report = await build(carId);
    expect(report.rollbacks).toEqual([
      { date: '2025-01-01', km: 60_000, previousDate: '2024-06-01', previousKm: 80_000 },
    ]);
    expect(report.mileage).toHaveLength(3);
    expect(report.summary).toMatchObject({ records: 4, rollbacks: 1, bodyWork: 1 });
    expect(report.services.find((s) => s.bodyWork)!.date).toBe('2024-06-01');
  });

  it('marks a job "under review" while its owner dispute is open (admin/19)', async () => {
    const carId = await w.car();
    const disputed = await visit(carId, '2025-01-01', 10_000, ['oil_change']);
    await visit(carId, '2025-06-01', 15_000, ['oil_change']);
    const [d] = await w.owner
      .insert(schema.disputes)
      .values({ carId, jobId: disputed, userId: w.userId, message: 'Never went to this garage' })
      .returning();
    let report = await build(carId);
    expect(report.services.map((s) => s.underReview)).toEqual([true, false]);
    expect(report.summary.underReview).toBe(1);
    await w.owner
      .update(schema.disputes)
      .set({ status: 'rejected', resolutionNote: 'Garage has the bill', resolvedAt: new Date() })
      .where(eq(schema.disputes.id, d!.id));
    report = await build(carId);
    expect(report.summary.underReview).toBe(0);
  });

  it("shows the garage's name only if it chose to; the chassis number only by its last 4", async () => {
    const carId = await w.car();
    const chassisNo = `NZE161${String(Date.now()).slice(-7)}`;
    await w.owner.update(schema.cars).set({ chassisNo }).where(eq(schema.cars.id, carId));
    await visit(carId, '2025-01-01', 10_000, ['oil_change']);
    await w.owner
      .update(schema.garages)
      .set({ showNameInReports: true })
      .where(eq(schema.garages.id, w.garageId));
    const report = await build(carId);
    await w.owner
      .update(schema.garages)
      .set({ showNameInReports: false })
      .where(eq(schema.garages.id, w.garageId));
    expect(report.services[0]!.garage).toBe('Test Motors');
    expect(report.car.chassisLast4).toBe(chassisNo.slice(-4));
    expect(JSON.stringify(report)).not.toMatch(/NZE161/);
  });

  it('includes the history of a duplicate car that ops merged into it, and follows a merged car', async () => {
    const real = await w.car();
    const duplicate = await w.car();
    await visit(real, '2025-02-01', 20_000, ['oil_change']);
    await visit(duplicate, '2025-01-01', 15_000, ['tuning']);
    await w.owner
      .update(schema.cars)
      .set({ mergedIntoId: real })
      .where(eq(schema.cars.id, duplicate));
    const report = await build(real);
    expect(report.services.map((s) => s.date)).toEqual(['2025-01-01', '2025-02-01']);
    // An order placed for the duplicate gets the same history.
    expect((await build(duplicate)).services).toEqual(report.services);
  });
});

describe('privacy', () => {
  it('no customer data, prices, notes, part names or photos reach a report', async () => {
    const carId = await w.car();
    const [customer] = await w.owner
      .insert(schema.customers)
      .values({ garageId: w.garageId, name: 'SECRET_CUSTOMER_NAME', phone: '+923217654321' })
      .returning();
    const jobId = await w.job(carId, '2025-04-01', 70_000, { status: 'approved' }); // with a photo
    await w.owner
      .update(schema.jobs)
      .set({ customerId: customer!.id, notes: 'SECRET_NOTE', totalPkr: 987_654 })
      .where(eq(schema.jobs.id, jobId));
    await w.owner.insert(schema.jobItems).values({
      jobId,
      workType: 'engine',
      description: 'SECRET_DESCRIPTION',
      partName: 'SECRET_PART',
      partPricePkr: 876_543,
      labourPricePkr: 765_432,
    });
    const text = JSON.stringify(await build(carId));
    for (const secret of [
      'SECRET',
      '7654321',
      '987654',
      '876543',
      '765432',
      customer!.id,
      `jobs/${w.garageId}`, // photo storage keys
      w.userId, // the mechanic
    ])
      expect(text).not.toContain(secret);
  });

  it('the snapshot has exactly these fields: adding one must be a deliberate change', async () => {
    const carId = await w.car();
    await visit(carId, '2025-01-01', 10_000, ['oil_change']);
    await visit(carId, '2025-02-01', 9_000, ['oil_change']);
    const report = await build(carId);
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(report)).toEqual([
      'builtAt',
      'car',
      'mileage',
      'rollbacks',
      'services',
      'summary',
      'version',
    ]);
    expect(keys(report.car)).toEqual(['chassisLast4', 'make', 'model', 'regNo', 'year']);
    expect(keys(report.services[0]!)).toEqual([
      'bodyWork',
      'city',
      'date',
      'garage',
      'jobId',
      'odometerKm',
      'underReview',
      'workTypes',
    ]);
    expect(keys(report.mileage[0]!)).toEqual(['date', 'km']);
    expect(keys(report.rollbacks[0]!)).toEqual(['date', 'km', 'previousDate', 'previousKm']);
  });
});
