import { type Db, REPORTABLE_JOB, reportCarIds, schema, type Tx, withSystem } from '@carfax/db';
import {
  BODY_WORK_TYPES,
  REPORT_SNAPSHOT_VERSION,
  type ReportRollback,
  type ReportService,
  type ReportSnapshot,
  ReportSnapshotSchema,
} from '@carfax/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';

const bodyWork = new Set<string>(BODY_WORK_TYPES);

/**
 * Builds a car's history report (workers/06) from `cars`, `jobs`, `job_items` and the garage's
 * city (and name, if it chose to show it) only: customers, photos, prices and free text are never
 * read, so they can't leak. Jobs: REPORTABLE_JOB (approved, not excluded), across cars merged into
 * this one. Returns null if the car doesn't exist.
 */
export async function buildReportSnapshot(
  tx: Tx,
  carId: string,
  now = new Date(),
): Promise<ReportSnapshot | null> {
  const ids = await reportCarIds(tx, carId);
  if (!ids.length) return null;
  const rootId = ids[0]!;

  const [car] = (
    await tx.execute(sql`
      select c.make, c.model, c.year, c.chassis_no as "chassisNo",
        (select reg_no from car_registrations r where r.car_id = c.id and r.valid_to is null
          order by r.valid_from desc limit 1) as "regNo"
      from cars c where c.id = ${rootId}`)
  ).rows as {
    make: string | null;
    model: string | null;
    year: number | null;
    chassisNo: string | null;
    regNo: string | null;
  }[];

  const jobs = (
    await tx.execute(sql`
      select j.id, j.service_date::text as "date",
        case when j.odometer_not_working then null else j.odometer_km end as "km",
        g.city, case when g.show_name_in_reports then g.name end as "garage",
        array(select distinct i.work_type from job_items i
          where i.job_id = j.id and i.deleted_at is null order by 1) as "workTypes"
      from jobs j join garages g on g.id = j.garage_id
      where j.car_id in ${ids} and ${REPORTABLE_JOB}
      order by j.service_date, j.synced_at, j.id`)
  ).rows as {
    id: string;
    date: string;
    km: number | null;
    city: string;
    garage: string | null;
    workTypes: string[];
  }[];

  const services: ReportService[] = jobs.map((j) => ({
    jobId: j.id,
    date: j.date,
    odometerKm: j.km,
    workTypes: j.workTypes,
    city: j.city,
    garage: j.garage,
    bodyWork: j.workTypes.some((w) => bodyWork.has(w)),
    // Disputes arrive with db/12 and admin/19; until then nothing is under review.
    underReview: false,
  }));

  const mileage = services
    .filter((s) => s.odometerKm !== null)
    .map((s) => ({ date: s.date, km: s.odometerKm! }));
  const rollbacks: ReportRollback[] = [];
  let highest: { date: string; km: number } | null = null;
  for (const reading of mileage) {
    if (highest && reading.km < highest.km)
      rollbacks.push({
        date: reading.date,
        km: reading.km,
        previousDate: highest.date,
        previousKm: highest.km,
      });
    if (!highest || reading.km >= highest.km) highest = reading;
  }

  // Parsing checks the shape at runtime too: an unexpected field fails the build, not the buyer.
  return ReportSnapshotSchema.parse({
    version: REPORT_SNAPSHOT_VERSION,
    builtAt: now.toISOString(),
    car: {
      make: car!.make,
      model: car!.model,
      year: car!.year,
      regNo: car!.regNo,
      chassisLast4: car!.chassisNo ? car!.chassisNo.slice(-4) : null,
    },
    summary: {
      records: services.length,
      firstDate: services[0]?.date ?? null,
      lastDate: services.at(-1)?.date ?? null,
      lastOdometerKm: mileage.at(-1)?.km ?? null,
      rollbacks: rollbacks.length,
      bodyWork: services.filter((s) => s.bodyWork).length,
      underReview: services.filter((s) => s.underReview).length,
    },
    mileage,
    rollbacks,
    services,
  } satisfies ReportSnapshot);
}

/** An order is ready to build once paid, or straight away when it's free (db/11). */
const READY = sql`(${schema.reportOrders.status} = 'paid' or (${schema.reportOrders.status} = 'pending' and ${schema.reportOrders.pricePkr} = 0))`;

export type BuildResult =
  | { status: 'built'; records: number }
  | { status: 'skipped'; reason: 'not_found' | 'already_built' | 'not_ready' | 'car_not_found' };

/**
 * Builds an order's report and saves it on the order, once: a built report is never rebuilt, so
 * later corrections don't change what the buyer got (a corrected report is a new order).
 */
export async function buildOrderReport(
  db: Db,
  orderId: string,
  now = new Date(),
): Promise<BuildResult> {
  return withSystem(db, async (tx) => {
    const [order] = await tx
      .select({
        carId: schema.reportOrders.carId,
        builtAt: schema.reportOrders.builtAt,
        ready: READY,
      })
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, orderId))
      .for('update');
    if (!order) return { status: 'skipped', reason: 'not_found' };
    if (order.builtAt) return { status: 'skipped', reason: 'already_built' };
    if (!order.ready) return { status: 'skipped', reason: 'not_ready' };
    const snapshot = await buildReportSnapshot(tx, order.carId, now);
    if (!snapshot) return { status: 'skipped', reason: 'car_not_found' };
    await tx
      .update(schema.reportOrders)
      .set({ reportSnapshot: snapshot, builtAt: now })
      .where(and(eq(schema.reportOrders.id, orderId), isNull(schema.reportOrders.builtAt)));
    // The PDF (workers/07) is made from this snapshot; its job is queued here once it exists.
    return { status: 'built', records: snapshot.summary.records };
  });
}

/** Orders ready to build for 30 seconds but not built (their queue entry was lost, or never added). */
export async function ordersToBuild(db: Db, limit = 100): Promise<string[]> {
  return withSystem(db, async (tx) =>
    (
      await tx
        .select({ id: schema.reportOrders.id })
        .from(schema.reportOrders)
        .where(
          and(
            isNull(schema.reportOrders.builtAt),
            READY,
            sql`${schema.reportOrders.createdAt} < now() - interval '30 seconds'`,
          ),
        )
        .orderBy(schema.reportOrders.createdAt)
        .limit(limit)
    ).map((r) => r.id),
  );
}
