import { type Schema, unwrap } from '@carfax/api-client';
import { api } from '@/lib/api';
import type { CarDetail } from '@/lib/cars';
import type { JobReview } from '@/lib/jobs';

export type DuplicatePair = Schema<'DuplicatesDto'>['items'][number];

/** GET /v1/admin/cars/duplicates (admin/13). */
export const fetchDuplicates = () => unwrap(api.GET('/v1/admin/cars/duplicates'));

/** POST /v1/admin/cars/merge: the merged car's jobs, plates and orders move to the kept car. */
export const mergeCars = (keepId: string, mergeId: string, note: string) =>
  unwrap(api.POST('/v1/admin/cars/merge', { body: { keepId, mergeId, note } }));

/** POST /v1/admin/cars/merge/:auditId/undo, within 30 days. */
export const undoMerge = (auditId: number, note: string) =>
  unwrap(
    api.POST('/v1/admin/cars/merge/{auditId}/undo', {
      params: { path: { auditId } },
      body: { note },
    }),
  );

/** POST /v1/admin/cars/duplicates/dismiss: not the same car, don't suggest again. */
export const dismissPair = (carId: string, otherCarId: string, note: string) =>
  unwrap(api.POST('/v1/admin/cars/duplicates/dismiss', { body: { carId, otherCarId, note } }));

export const REASON_LABELS: Record<string, string> = {
  plate_and_chassis_disagree: 'Plate and chassis point at different cars',
  plate_one_character_apart: 'Plates one character apart, same make and model',
};

/**
 * Both cars' jobs as one mileage timeline, by date; the merged car's jobs highlighted, so a
 * reading that doesn't fit shows before merging.
 */
export function combinedTimeline(keep: CarDetail, merge: CarDetail): JobReview['carTimeline'] {
  return [
    ...keep.jobs.map((j) => ({ j, other: false })),
    ...merge.jobs.map((j) => ({ j, other: true })),
  ]
    .sort((a, b) => a.j.serviceDate.localeCompare(b.j.serviceDate))
    .map(({ j, other }) => ({
      jobId: j.id,
      serviceDate: j.serviceDate,
      odometerKm: j.odometerKm,
      status: j.status,
      garage: j.garage.name,
      isThisJob: other,
    }));
}

/** Mileage drops the merge would create: a reading below an earlier one. */
export function dropsAfterMerge(timeline: JobReview['carTimeline']): number {
  let highest = -1;
  let drops = 0;
  for (const t of timeline) {
    if (t.odometerKm === null || t.status === 'rejected') continue;
    if (t.odometerKm < highest) drops++;
    highest = Math.max(highest, t.odometerKm);
  }
  return drops;
}
