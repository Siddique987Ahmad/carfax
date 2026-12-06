import { type Schema, unwrap } from '@carfax/api-client';
import { api } from '@/lib/api';

export type GarageRow = Schema<'GarageListDto'>['items'][number];
export type GarageSort = 'newest' | 'most_jobs' | 'least_active';
export const GARAGES_PAGE_SIZE = 25;

export interface GarageListParams {
  status: 'pending' | 'active' | 'suspended' | 'all';
  city: string;
  q: string;
  sort: GarageSort;
  page: number;
}

/** GET /v1/admin/garages (admin/07). */
export const fetchGarages = (p: GarageListParams) =>
  unwrap(
    api.GET('/v1/admin/garages', {
      params: {
        query: {
          ...(p.status !== 'all' ? { status: p.status } : {}),
          ...(p.city ? { city: p.city as never } : {}),
          ...(p.q ? { q: p.q } : {}),
          sort: p.sort,
          page: p.page,
          pageSize: GARAGES_PAGE_SIZE,
        },
      },
    }),
  );

/** Days between a YYYY-MM-DD date and today (Pakistan time). */
export function daysSince(date: string, now = new Date()): number {
  const today = new Date(now.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
}

/** An active garage this long without a job has probably stopped logging (product doc). */
export const STALE_AFTER_DAYS = 14;

export function lastJobLabel(date: string | null, now = new Date()): string {
  if (!date) return 'Never';
  const days = daysSince(date, now);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return `${days} days ago`;
}

export const isStale = (g: Pick<GarageRow, 'status' | 'lastJobDate'>, now = new Date()) =>
  g.status === 'active' && (!g.lastJobDate || daysSince(g.lastJobDate, now) >= STALE_AFTER_DAYS);

export type GarageDetail = Schema<'GarageDetailDto'>;
export type GarageAction = 'approve' | 'suspend' | 'reactivate';

/** GET /v1/admin/garages/:id (admin/08). */
export const fetchGarage = (id: string) =>
  unwrap(api.GET('/v1/admin/garages/{id}', { params: { path: { id } } }));

/** Approve, suspend or reactivate, with the reason (audited; the garage sees it). */
export const changeGarageStatus = (id: string, action: GarageAction, reason: string) =>
  unwrap(
    api.POST('/v1/admin/garages/{id}/{action}', {
      params: { path: { id, action } },
      body: { reason },
    }),
  );

/** Which actions a status allows (the API refuses the rest with 409). */
export const ACTIONS_FOR: Record<GarageDetail['status'], GarageAction[]> = {
  pending: ['approve', 'suspend'],
  active: ['suspend'],
  suspended: ['reactivate'],
};

export const googleMapsUrl = (p: { lat: number; lng: number }) =>
  `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

/**
 * Places points around the pin on a square of `size` px: kilometres east and north of the pin,
 * scaled so the farthest point fits (at least a 1 km radius, so nearby points don't spread out).
 */
export function plotAroundPin(
  pin: { lat: number; lng: number },
  points: { lat: number; lng: number }[],
  size: number,
): { x: number; y: number }[] {
  const kmPerDegLat = 111.32;
  const kmPerDegLng = 111.32 * Math.cos((pin.lat * Math.PI) / 180);
  const offsets = points.map((p) => ({
    east: (p.lng - pin.lng) * kmPerDegLng,
    north: (p.lat - pin.lat) * kmPerDegLat,
  }));
  const radius = Math.max(1, ...offsets.map((o) => Math.max(Math.abs(o.east), Math.abs(o.north))));
  const half = size / 2;
  const scale = (half - 8) / radius;
  return offsets.map((o) => ({ x: half + o.east * scale, y: half - o.north * scale }));
}
