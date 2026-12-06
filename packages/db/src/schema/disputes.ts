import { CLAIM_METHODS, DISPUTE_STATUSES } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { cars } from './cars';
import { createdAt, updatedAt } from './columns';
import { jobs } from './jobs';
import { users } from './users';

export const disputeStatus = pgEnum('dispute_status', DISPUTE_STATUSES);
export const claimMethod = pgEnum('claim_method', CLAIM_METHODS);

/**
 * An owner's claim on a car (api/20): they see its record for free and can dispute entries. A car
 * can be claimed by several people over time (it was sold); an earlier owner then sees records
 * only up to the day the next owner claimed it. One claim per car and person.
 */
export const carClaims = pgTable(
  'car_claims',
  {
    id: uuid().primaryKey().defaultRandom(),
    carId: uuid()
      .notNull()
      .references(() => cars.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    method: claimMethod().notNull(),
    claimedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('car_claims_car_user_unique').on(t.carId, t.userId),
    index().on(t.userId),
    pgPolicy('car_claims_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);

/**
 * A car owner reporting a wrong entry (db/12, admin/19), filed on the owner page (web/17). While
 * `open`, the job is "under review" in reports. The team fixes it with the correction tools
 * (admin/12) or rejects it, with a note the owner is sent.
 */
export const disputes = pgTable(
  'disputes',
  {
    id: uuid().primaryKey().defaultRandom(),
    carId: uuid()
      .notNull()
      .references(() => cars.id),
    /** The entry they dispute; null when it's about the car itself (e.g. the model). */
    jobId: uuid().references(() => jobs.id),
    /** The owner who filed it; the result goes to their phone. */
    userId: uuid()
      .notNull()
      .references(() => users.id),
    message: text().notNull(),
    status: disputeStatus().notNull().default('open'),
    resolutionNote: text(),
    resolvedBy: uuid().references(() => users.id),
    resolvedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'disputes_resolved_together',
      sql`(${t.status} = 'open') = (${t.resolvedAt} IS NULL) AND (${t.status} = 'open') = (${t.resolutionNote} IS NULL)`,
    ),
    check('disputes_message_length', sql`length(${t.message}) BETWEEN 5 AND 2000`),
    index().on(t.status, t.createdAt),
    index().on(t.carId),
    index().on(t.jobId),
    pgPolicy('disputes_system_only', {
      for: 'all',
      using: sql`current_setting('app.scope', true) = 'system'`,
      withCheck: sql`current_setting('app.scope', true) = 'system'`,
    }),
  ],
);
