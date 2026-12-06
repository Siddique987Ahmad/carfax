import { SPOT_CHECK_RESULTS } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  date,
  index,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt } from './columns';
import { garages } from './garages';
import { users } from './users';

export const spotCheckResult = pgEnum('spot_check_result', SPOT_CHECK_RESULTS);

/**
 * Visits by the team to a garage (db/09, admin/15): the paper trail behind the product doc's
 * "spot-checked and can be removed". Ops data only: garages never see these rows.
 */
export const garageSpotChecks = pgTable(
  'garage_spot_checks',
  {
    id: uuid().primaryKey().defaultRandom(),
    garageId: uuid()
      .notNull()
      .references(() => garages.id),
    visitedAt: timestamp({ withTimezone: true }).notNull(),
    visitedBy: uuid()
      .notNull()
      .references(() => users.id),
    result: spotCheckResult().notNull(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.garageId, t.visitedAt),
    // System scope only (admin panel, workers): a garage's own session sees nothing.
    pgPolicy('garage_spot_checks_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);

/**
 * Nightly snapshots of the product metrics (db/09, admin/16): one row per date, city and metric.
 * A rerun overwrites (primary key), so the backfill is safe to repeat. `value` is null when the
 * metric has nothing to measure that day (e.g. no reminder window closed).
 */
export const dailyMetrics = pgTable(
  'daily_metrics',
  {
    date: date().notNull(),
    /** A city from CITIES, or 'all'. */
    city: text().notNull(),
    /** A name from METRICS in @carfax/shared (checked by Zod, not the database). */
    metric: text().notNull(),
    value: numeric({ mode: 'number' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.date, t.city, t.metric] }), index().on(t.metric, t.date)],
);
