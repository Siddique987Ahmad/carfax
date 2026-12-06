import { type Schema, unwrap } from '@carfax/api-client';
import { api } from '@/lib/api';

export type Stats = Schema<'StatsDto'>;
export type MetricStat = Stats['metrics'][number];

export const RANGES = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: 'Year' },
] as const;

const pakistanDay = (back: number) =>
  new Date(Date.now() + 5 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10);

/** GET /v1/admin/stats (admin/16) for the last `days` days, the whole country or one city. */
export const fetchStats = (days: number, city: string) =>
  unwrap(
    api.GET('/v1/admin/stats', {
      params: {
        query: {
          from: pakistanDay(days),
          to: pakistanDay(0),
          ...(city ? { city: city as never } : {}),
        },
      },
    }),
  );

/** A value as people read it: shares as %, per-week to one decimal, counts as whole numbers. */
export function formatMetric(value: number | null, unit: MetricStat['unit']): string {
  if (value === null) return '—';
  if (unit === 'share') return `${Math.round(value * 100)}%`;
  if (unit === 'per_week') return value.toLocaleString('en-PK', { maximumFractionDigits: 1 });
  return Math.round(value).toLocaleString('en-PK');
}

/** A target as text: numbers in the metric's unit ("10+", "90%"), words as written. */
export function formatTarget(target: MetricStat['pilotTarget'], unit: MetricStat['unit']): string {
  if (target === null) return '—';
  if (typeof target === 'string') return target;
  return unit === 'share' ? `${Math.round(target * 100)}%` : `${target}+`;
}

/** Met (true), missed (false), or no numeric target (null). All targets are "at least". */
export const targetMet = (value: number | null, target: MetricStat['pilotTarget']) =>
  value === null || typeof target !== 'number' ? null : value >= target;

/** Up, down or flat against 30 days before. */
export function trend(m: Pick<MetricStat, 'value' | 'previous'>): 'up' | 'down' | 'flat' | null {
  if (m.value === null || m.previous === null) return null;
  if (Math.abs(m.value - m.previous) < 1e-9) return 'flat';
  return m.value > m.previous ? 'up' : 'down';
}
