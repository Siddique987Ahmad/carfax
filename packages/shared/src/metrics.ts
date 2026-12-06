/**
 * The product doc's go/no-go metrics (admin/16), written nightly to `daily_metrics` (db/09), one
 * row per date, city ('all' for the whole country) and metric. Adding a metric needs no migration.
 */
export const METRICS = [
  'active_garages',
  'jobs_per_garage_week',
  'odometer_photo_share',
  'reminder_return_rate',
  'report_search_hit_rate',
  'paying_buyers',
  'cars_with_history',
  'jobs',
] as const;
export type Metric = (typeof METRICS)[number];

/** The city value for country-wide totals, so the primary key needs no NULLs. */
export const ALL_CITIES = 'all';

export interface MetricInfo {
  label: string;
  /** How to show the value. A share is stored 0–1. */
  unit: 'count' | 'share' | 'per_week';
  /** What it counts, in a line. */
  help: string;
  /** Product doc targets: pilot (month 4) and one city (month 12). Text when there's no number. */
  pilot: number | string | null;
  oneCity: number | string | null;
  /** Set when the data behind it doesn't exist yet: the dashboard says "not live yet". */
  notLiveUntil?: string;
}

export const METRIC_INFO: Record<Metric, MetricInfo> = {
  active_garages: {
    label: 'Active garages',
    unit: 'count',
    help: 'Garages that logged at least one job in the last 7 days',
    pilot: 5,
    oneCity: 100,
  },
  jobs_per_garage_week: {
    label: 'Jobs per garage per week',
    unit: 'per_week',
    help: 'Jobs in the last 7 days divided by active garages',
    pilot: 10,
    oneCity: 15,
  },
  odometer_photo_share: {
    label: 'Jobs with an odometer photo',
    unit: 'share',
    help: 'Jobs in the last 30 days with a reading that have an uploaded odometer photo',
    pilot: 0.9,
    oneCity: 0.95,
  },
  reminder_return_rate: {
    label: 'Customers who came back after a reminder',
    unit: 'share',
    help: 'Reminders sent whose return window closed in the last 90 days that brought the car back',
    pilot: 'Measure baseline',
    oneCity: 'Up vs baseline',
  },
  report_search_hit_rate: {
    label: 'Report searches that find a history',
    unit: 'share',
    help: 'Searches on the website in the last 30 days that found at least one record (whole country only)',
    pilot: 'Not yet measured',
    oneCity: 0.3,
  },
  paying_buyers: {
    label: 'Paying report buyers and dealers',
    unit: 'count',
    help: 'Different buyers with a paid report order in the last 30 days',
    pilot: '0 (free tests)',
    oneCity: 'First paying dealers',
  },
  cars_with_history: {
    label: 'Cars with 2 or more records',
    unit: 'count',
    help: 'Cars whose report would show at least 2 records: what makes a report worth buying',
    pilot: null,
    oneCity: null,
  },
  jobs: {
    label: 'Jobs',
    unit: 'count',
    help: 'Jobs with this service date',
    pilot: null,
    oneCity: null,
  },
};

/** True if the value meets a numeric target (all targets are "at least"). */
export const meetsTarget = (value: number | null, target: MetricInfo['pilot']) =>
  value !== null && typeof target === 'number' ? value >= target : null;
