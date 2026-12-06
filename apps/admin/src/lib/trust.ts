import { type Schema, unwrap } from '@carfax/api-client';
import type { SpotCheckResult } from '@carfax/shared';
import { api } from '@/lib/api';

export type RiskGarage = Schema<'RiskDto'>['items'][number];
export type GarageTrust = Schema<'TrustDto'>;

/** GET /v1/admin/garages/risk (admin/15). */
export const fetchRisk = () => unwrap(api.GET('/v1/admin/garages/risk'));

/** GET /v1/admin/garages/:id/trust. */
export const fetchTrust = (id: string) =>
  unwrap(api.GET('/v1/admin/garages/{id}/trust', { params: { path: { id } } }));

/** POST /v1/admin/garages/:id/spot-checks: `removed` suspends and needs `excludeJobs`. */
export const addSpotCheck = (
  id: string,
  body: { visitedAt: string; result: SpotCheckResult; notes?: string; excludeJobs?: boolean },
) => unwrap(api.POST('/v1/admin/garages/{id}/spot-checks', { params: { path: { id } }, body }));

/** POST /v1/admin/garages/:id/report-exclusion. */
export const setReportExclusion = (id: string, exclude: boolean, reason: string) =>
  unwrap(
    api.POST('/v1/admin/garages/{id}/report-exclusion', {
      params: { path: { id } },
      body: { exclude, reason },
    }),
  );

export const RESULT_LABELS: Record<SpotCheckResult, string> = {
  ok: 'All fine',
  issues: 'Issues found',
  removed: 'Removed',
};

/** Colour band for a score: under 60 needs a visit soon, under 85 is worth a look. */
export const scoreTone = (score: number) =>
  score < 60 ? 'danger' : score < 85 ? 'warning' : ('success' as const);

/** A datetime-local value (local time) as an ISO string. */
export const localToIso = (value: string) => new Date(value).toISOString();
