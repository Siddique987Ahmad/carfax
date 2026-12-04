import { z } from 'zod';

/**
 * A car history report as it was built (workers/06): saved on the order (`report_orders.
 * report_snapshot`) and never changed, so the report a buyer paid for stays the same. The report
 * page (web/09) and the PDF (workers/07) are both made from it; their texts (including the
 * "only what partner workshops recorded" statement) live in @carfax/i18n.
 *
 * Privacy (product doc): no customer data, no photos, no prices or free text from job cards, the
 * chassis number's last 4 characters only, and a garage's name only if it chose to show it.
 * Every object is strict, so a new field can't slip in without changing this schema (and its
 * privacy test in workers/test/reports.test.ts).
 */
export const REPORT_SNAPSHOT_VERSION = 1;

const isoDay = z.iso.date();

export const ReportServiceSchema = z.strictObject({
  /** For disputes (admin/19): which record the car owner says is wrong. */
  jobId: z.uuid(),
  date: isoDay,
  /** Null when the odometer wasn't working. */
  odometerKm: z.number().int().nullable(),
  /** WORK_TYPES codes, sorted. */
  workTypes: z.array(z.string()),
  /** A CITIES code: where the garage is. */
  city: z.string(),
  /** Only when the garage chose to show its name in reports. */
  garage: z.string().nullable(),
  /** Denting or painting (BODY_WORK_TYPES): possible accident repair. */
  bodyWork: z.boolean(),
  /** A car owner disputes this record and ops haven't decided yet (admin/19). */
  underReview: z.boolean(),
});
export type ReportService = z.infer<typeof ReportServiceSchema>;

export const ReportRollbackSchema = z.strictObject({
  date: isoDay,
  km: z.number().int(),
  /** The highest earlier reading, which this one is below. */
  previousDate: isoDay,
  previousKm: z.number().int(),
});
export type ReportRollback = z.infer<typeof ReportRollbackSchema>;

export const ReportSnapshotSchema = z.strictObject({
  version: z.literal(REPORT_SNAPSHOT_VERSION),
  builtAt: z.iso.datetime(),
  car: z.strictObject({
    make: z.string().nullable(),
    model: z.string().nullable(),
    year: z.number().int().nullable(),
    /** The current plate. */
    regNo: z.string().nullable(),
    chassisLast4: z.string().length(4).nullable(),
  }),
  summary: z.strictObject({
    records: z.number().int(),
    firstDate: isoDay.nullable(),
    lastDate: isoDay.nullable(),
    lastOdometerKm: z.number().int().nullable(),
    rollbacks: z.number().int(),
    bodyWork: z.number().int(),
    underReview: z.number().int(),
  }),
  /** Readings in date order (records with a working odometer). */
  mileage: z.array(z.strictObject({ date: isoDay, km: z.number().int() })),
  /** Readings lower than an earlier one: possible rollback (or a typo ops didn't correct). */
  rollbacks: z.array(ReportRollbackSchema),
  /** Oldest first. */
  services: z.array(ReportServiceSchema),
});
export type ReportSnapshot = z.infer<typeof ReportSnapshotSchema>;

/** The free preview shows a range, never the exact count, so it can't map the database (web/07). */
export type RecordCountRange = '0' | '1-2' | '3-5' | '6+';
export function recordCountRange(count: number): RecordCountRange {
  if (count <= 0) return '0';
  if (count <= 2) return '1-2';
  if (count <= 5) return '3-5';
  return '6+';
}
