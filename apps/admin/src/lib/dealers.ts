import { type Schema, unwrap } from '@carfax/api-client';
import type { CreditReason, DealerStatus } from '@carfax/shared';
import { api } from '@/lib/api';

export type DealerRow = Schema<'DealersDto'>['items'][number];
export type Dealer = Schema<'DealerDto'>;
export type DealerPlan = {
  businessName: string;
  planName: string;
  monthlyCredits: number;
  pricePkr: number;
  verifiedBadge: boolean;
};

export const REASON_LABEL: Record<CreditReason, string> = {
  grant: 'Granted',
  monthly: 'Plan credits',
  use: 'Report',
  expire: 'Expired',
  refund: 'Refunded',
};
export const DEALER_STATUS_LABEL: Record<DealerStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  closed: 'Closed',
};

/** "2026-12" as "December 2026". */
export const monthLabel = (period: string) =>
  new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-PK', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** GET /v1/admin/dealers (admin/18). */
export const fetchDealers = (q: { q: string; status: string }) =>
  unwrap(
    api.GET('/v1/admin/dealers', {
      params: {
        query: {
          ...(q.q ? { q: q.q } : {}),
          ...(q.status ? { status: q.status as DealerStatus } : {}),
        },
      },
    }),
  );

export const fetchDealer = (id: string) =>
  unwrap(api.GET('/v1/admin/dealers/{id}', { params: { path: { id } } }));

/** POST /v1/admin/dealers: this month's credits are added at once. */
export const createDealer = (body: DealerPlan & { phone: string; name: string }) =>
  unwrap(api.POST('/v1/admin/dealers', { body }));

/** PATCH /v1/admin/dealers/:id, with a reason. */
export const updateDealer = (
  id: string,
  body: Partial<DealerPlan> & { status?: DealerStatus; reason: string },
) => unwrap(api.PATCH('/v1/admin/dealers/{id}', { params: { path: { id } }, body }));

/** POST /v1/admin/dealers/:id/credits, with a reason. */
export const grantCredits = (id: string, credits: number, reason: string) =>
  unwrap(
    api.POST('/v1/admin/dealers/{id}/credits', {
      params: { path: { id } },
      body: { credits, reason },
    }),
  );
