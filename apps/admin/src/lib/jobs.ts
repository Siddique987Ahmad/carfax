import { type Schema, unwrap } from '@carfax/api-client';
import { FLAG_CODES, FLAG_DESCRIPTIONS, type FlagCode } from '@carfax/shared';
import { api } from '@/lib/api';

export type FlaggedJob = Schema<'FlaggedListDto'>['items'][number];
export type FlaggedCounts = Schema<'FlaggedCountsDto'>;
export const FLAGGED_PAGE_SIZE = 25;

export interface FlaggedFilters {
  code: string;
  city: string;
  garageId: string;
}

const filterQuery = (f: Omit<FlaggedFilters, 'code'>) => ({
  ...(f.city ? { city: f.city as never } : {}),
  ...(f.garageId ? { garageId: f.garageId } : {}),
});

/** GET /v1/admin/jobs/flagged (admin/09), oldest first. */
export const fetchFlagged = (f: FlaggedFilters, page: number) =>
  unwrap(
    api.GET('/v1/admin/jobs/flagged', {
      params: {
        query: {
          ...filterQuery(f),
          ...(f.code ? { code: f.code as FlagCode } : {}),
          page,
          pageSize: FLAGGED_PAGE_SIZE,
        },
      },
    }),
  );

/** Counts for the tabs (with the page's filters) and the menu badge (none). */
export const fetchFlaggedCounts = (f: Omit<FlaggedFilters, 'code'> = { city: '', garageId: '' }) =>
  unwrap(api.GET('/v1/admin/jobs/flagged/counts', { params: { query: filterQuery(f) } }));

/** The menu badge's query: shared by the layout and the queue page. */
export const FLAGGED_BADGE_QUERY = {
  queryKey: ['flagged-counts', 'all'],
  queryFn: () => fetchFlaggedCounts(),
  refetchInterval: 60_000,
  meta: { silent: true },
} as const;

/** Short names for the tabs; the long text is FLAG_DESCRIPTIONS in @carfax/shared. */
export const FLAG_LABELS: Record<FlagCode, string> = {
  MILEAGE_DROP: 'Mileage drop',
  NO_PHOTO: 'No photo',
  OCR_MISMATCH: 'Photo reading differs',
  MANY_JOBS_SHORT_TIME: 'Many visits',
  FAR_FROM_GARAGE: 'Far from garage',
  PHOTO_METADATA_MISMATCH: 'Photo date/place',
};
export const flagLabel = (code: string) => FLAG_LABELS[code as FlagCode] ?? code;
export const flagDescription = (code: string) => FLAG_DESCRIPTIONS[code as FlagCode] ?? code;
export { FLAG_CODES };

/** Waiting longer than this and the row turns amber: the target is a review within a day. */
export const REVIEW_TARGET_HOURS = 24;

export function waitingLabel(flaggedAt: string, now = new Date()): string {
  const hours = Math.max(0, (now.getTime() - Date.parse(flaggedAt)) / 3_600_000);
  if (hours < 1) return 'waiting under an hour';
  if (hours < 24) {
    const h = Math.floor(hours);
    return `waiting ${h} hour${h === 1 ? '' : 's'}`;
  }
  const d = Math.floor(hours / 24);
  return `waiting ${d} day${d === 1 ? '' : 's'}`;
}

export const isOverdue = (flaggedAt: string, now = new Date()) =>
  now.getTime() - Date.parse(flaggedAt) > REVIEW_TARGET_HOURS * 3_600_000;

export type JobReview = Schema<'JobReviewDto'>;
export type ReviewPhoto = JobReview['photos'][number];

/** GET /v1/admin/jobs/:id (admin/10). Photo links last 5 minutes: refetched before then. */
export const fetchJobReview = (id: string) =>
  unwrap(api.GET('/v1/admin/jobs/{id}', { params: { path: { id } } }));

export const fetchOriginalPhoto = (jobId: string, photoId: string) =>
  unwrap(
    api.GET('/v1/admin/jobs/{id}/photos/{photoId}/original', {
      params: { path: { id: jobId, photoId } },
    }),
  );

export const decideJob = (
  id: string,
  body: { decision: 'approve' | 'reject'; note: string; correctedOdometerKm?: number },
) => unwrap(api.PATCH('/v1/admin/jobs/{id}', { params: { path: { id } }, body }));

/** Jobs a decision can be made on; others are already decided. */
export const canDecide = (status: string) => status === 'flagged' || status === 'submitted';

/** `oil_change` → "Oil change". */
export const workTypeLabel = (code: string) =>
  code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, ' ');

/**
 * Points for the mileage chart: x by date (evenly spaced by time), y by km, inside a box with
 * `pad` px of margin. Jobs without a reading are left out.
 */
export function mileagePoints(
  timeline: JobReview['carTimeline'],
  width: number,
  height: number,
  pad = 12,
) {
  const withKm = timeline.filter((t) => t.odometerKm !== null);
  const times = withKm.map((t) => Date.parse(t.serviceDate));
  const kms = withKm.map((t) => t.odometerKm!);
  const [t0, t1] = [Math.min(...times), Math.max(...times)];
  const [k0, k1] = [Math.min(0, ...kms), Math.max(...kms)];
  return withKm.map((t, i) => ({
    ...t,
    x: t1 === t0 ? width / 2 : pad + ((times[i]! - t0) / (t1 - t0)) * (width - 2 * pad),
    y: k1 === k0 ? height / 2 : height - pad - ((kms[i]! - k0) / (k1 - k0)) * (height - 2 * pad),
  }));
}
