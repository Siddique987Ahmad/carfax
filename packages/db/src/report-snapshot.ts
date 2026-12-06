import {
  BODY_WORK_TYPES,
  REPORT_SNAPSHOT_VERSION,
  type ReportRollback,
  type ReportService,
  type ReportSnapshot,
  ReportSnapshotSchema,
} from '@carfax/shared';
import { sql } from 'drizzle-orm';
import { REPORTABLE_JOB, reportCarIds } from './reports';
import type { Tx } from './scope';

const bodyWork = new Set<string>(BODY_WORK_TYPES);

/**
 * Builds a car's history report (workers/06) from `cars`, `jobs`, `job_items` and the garage's
 * city (and name, if it chose to show it), plus whether a job has an open dispute, only: customers, photos, prices and free text are never
 * read, so they can't leak. Jobs: REPORTABLE_JOB (approved, not excluded), across cars merged into
 * this one. Returns null if the car doesn't exist.
 */
export async function buildReportSnapshot(
  tx: Tx,
  carId: string,
  now = new Date(),
  opts: { until?: string } = {},
): Promise<ReportSnapshot | null> {
  // A previous owner sees records up to the day the next owner claimed the car (api/20).
  const until = opts.until ? sql`and j.service_date <= ${opts.until}::date` : sql``;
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
          where i.job_id = j.id and i.deleted_at is null order by 1) as "workTypes",
        exists(select 1 from disputes d where d.job_id = j.id and d.status = 'open') as "underReview"
      from jobs j join garages g on g.id = j.garage_id
      where j.car_id in ${ids} and ${REPORTABLE_JOB} ${until}
      order by j.service_date, j.synced_at, j.id`)
  ).rows as {
    id: string;
    date: string;
    km: number | null;
    city: string;
    garage: string | null;
    workTypes: string[];
    underReview: boolean;
  }[];

  const services: ReportService[] = jobs.map((j) => ({
    jobId: j.id,
    date: j.date,
    odometerKm: j.km,
    workTypes: j.workTypes,
    city: j.city,
    garage: j.garage,
    bodyWork: j.workTypes.some((w) => bodyWork.has(w)),
    // An owner disputes it and the team hasn't decided yet (admin/19): still shown, with a note.
    underReview: j.underReview,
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
