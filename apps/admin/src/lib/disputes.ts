import { type Schema, unwrap } from '@carfax/api-client';
import type { DisputeStatus } from '@carfax/shared';
import { api } from '@/lib/api';

export type DisputeRow = Schema<'DisputesDto'>['items'][number];
export type Dispute = Schema<'DisputeDto'>;

export const DISPUTE_TABS: { value: DisputeStatus; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'fixed', label: 'Fixed' },
  { value: 'rejected', label: 'Rejected' },
];

/** GET /v1/admin/disputes (admin/19): open ones oldest first. */
export const fetchDisputes = (status: DisputeStatus, page = 1) =>
  unwrap(api.GET('/v1/admin/disputes', { params: { query: { status, page, pageSize: 25 } } }));

export const fetchDispute = (id: string) =>
  unwrap(api.GET('/v1/admin/disputes/{id}', { params: { path: { id } } }));

/** POST /v1/admin/disputes/:id/resolve: the note goes to the owner. */
export const resolveDispute = (id: string, outcome: 'fixed' | 'rejected', note: string) =>
  unwrap(
    api.POST('/v1/admin/disputes/{id}/resolve', {
      params: { path: { id } },
      body: { outcome, note },
    }),
  );

/** The open-disputes count in the menu, refreshed every minute. */
export const DISPUTES_BADGE_QUERY = {
  queryKey: ['admin-disputes', 'open', 'count'],
  queryFn: () => fetchDisputes('open').then((r) => ({ total: r.total })),
  refetchInterval: 60_000,
  meta: { silent: true },
} as const;

export const CORRECTION_LABEL: Record<Dispute['corrections'][number]['action'], string> = {
  'job.correct': 'Job corrected',
  'job.reject': 'Job rejected',
  'car.edit': 'Car edited',
};
