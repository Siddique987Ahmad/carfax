import { type Schema, unwrap } from '@carfax/api-client';
import { api } from '@/lib/api';

export type CorrectionRequest = Schema<'RequestsDto'>['items'][number];
export type CorrectionStatus = CorrectionRequest['status'];

/** GET /v1/admin/correction-requests (admin/12): garage requests, open ones oldest first. */
export const fetchCorrectionRequests = (status: CorrectionStatus, page = 1) =>
  unwrap(
    api.GET('/v1/admin/correction-requests', {
      params: { query: { status, page, pageSize: 25 } },
    }),
  );

/** Approve (applies the proposal) or reject (the note is required and the garage sees it). */
export const decideCorrection = (id: string, decision: 'approve' | 'reject', note?: string) =>
  unwrap(
    api.POST('/v1/admin/correction-requests/{id}/{decision}', {
      params: { path: { id, decision } },
      body: note ? { note } : {},
    }),
  );

/** The open-request count for the menu badge, refreshed every minute. */
export const CORRECTIONS_BADGE_QUERY = {
  queryKey: ['correction-requests', 'open', 'count'],
  queryFn: () => fetchCorrectionRequests('open').then((r) => ({ total: r.total })),
  refetchInterval: 60_000,
  meta: { silent: true },
} as const;

/** A garage's proposal in words: "Reading → 48,000 km; Work → oil change, brakes". */
export function describeProposal(p: CorrectionRequest['proposed']): string {
  if (!p) return 'No values proposed: fix by hand if needed';
  const parts: string[] = [];
  if (p.odometerNotWorking === true) parts.push('Reading → not working');
  else if (typeof p.odometerKm === 'number')
    parts.push(`Reading → ${p.odometerKm.toLocaleString('en-PK')} km`);
  if (typeof p.serviceDate === 'string') parts.push(`Date → ${p.serviceDate}`);
  if (Array.isArray(p.items))
    parts.push(
      `Work → ${p.items.map((i: { workType?: string }) => i.workType?.replace(/_/g, ' ')).join(', ')}`,
    );
  return parts.join('; ') || 'No values proposed';
}
