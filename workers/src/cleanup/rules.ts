import { type Db, withSystem } from '@carfax/db';
import { RETENTION_DAYS } from '@carfax/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { BucketStorage } from '../storage';

export interface CleanupOptions {
  now: Date;
  /** Count only; delete nothing. */
  dryRun: boolean;
  /** Where photos are looked for: all of `jobs/`, or one garage's folder (tests share the bucket). */
  photoPrefix?: string;
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** Counts the rows a condition matches, or deletes them; either way returns how many. */
async function countOrDelete(db: Db, table: SQL, where: SQL, dryRun: boolean): Promise<number> {
  return withSystem(db, async (tx) => {
    const result = dryRun
      ? await tx.execute(sql`select count(*)::int as n from ${table} where ${where}`)
      : await tx.execute(sql`with gone as (delete from ${table} where ${where} returning 1)
          select count(*)::int as n from gone`);
    return (result.rows[0] as { n: number }).n;
  });
}

/**
 * Photos in storage that no job points to, 7 days after upload (workers/08). The app uploads a
 * photo before its job syncs (api/07), so a job deleted on the phone, or a phone lost before
 * syncing, leaves the file behind. A photo any `job_photos` row refers to, as its original or a
 * processed version, is never touched, whatever its job's status.
 */
export async function orphanPhotos(
  db: Db,
  photos: BucketStorage,
  { now, dryRun, photoPrefix = 'jobs/' }: CleanupOptions,
): Promise<number> {
  const cutoff = daysBefore(now, RETENTION_DAYS.orphanPhoto);
  let found = 0;
  for await (const page of photos.list(photoPrefix)) {
    const old = page.filter((o) => o.lastModified < cutoff).map((o) => o.key);
    if (!old.length) continue;
    const known = await withSystem(db, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select k from job_photos, unnest(array[storage_key, thumb_key, display_key]) as k
          where k = any(${sql.param(old)}::text[])`)
      ).rows as { k: string }[];
      return new Set(rows.map((r) => r.k));
    });
    const orphans = old.filter((key) => !known.has(key));
    found += orphans.length;
    if (!dryRun && orphans.length) await photos.deleteMany(orphans);
  }
  return found;
}

/** Refresh tokens revoked (rotated, signed out) or expired more than a day ago (api/03). */
export function deadRefreshTokens(db: Db, { now, dryRun }: CleanupOptions): Promise<number> {
  const cutoff = daysBefore(now, RETENTION_DAYS.deadRefreshToken).toISOString();
  return countOrDelete(
    db,
    sql`refresh_tokens`,
    sql`(revoked_at < ${cutoff}::timestamptz or expires_at < ${cutoff}::timestamptz)`,
    dryRun,
  );
}

/**
 * Report orders with a price that were never paid, 30 days on (db/11). Free orders, paid ones and
 * any order with a built report are kept: they're what a buyer received.
 */
export function unpaidOrders(db: Db, { now, dryRun }: CleanupOptions): Promise<number> {
  const cutoff = daysBefore(now, RETENTION_DAYS.unpaidOrder).toISOString();
  return countOrDelete(
    db,
    sql`report_orders`,
    sql`status in ('pending', 'cancelled') and price_pkr > 0 and built_at is null
      and created_at < ${cutoff}::timestamptz`,
    dryRun,
  );
}

/**
 * The IP hash on public searches, 30 days on (api/15). The rows stay: the dashboard's search hit
 * rate (admin/16) needs them, and without the hash they say nothing about who searched.
 */
export function searchIpHashes(db: Db, { now, dryRun }: CleanupOptions): Promise<number> {
  const cutoff = daysBefore(now, RETENTION_DAYS.searchIpHash).toISOString();
  const where = sql`ip_hash is not null and created_at < ${cutoff}::timestamptz`;
  return withSystem(db, async (tx) => {
    const result = dryRun
      ? await tx.execute(sql`select count(*)::int as n from searches where ${where}`)
      : await tx.execute(sql`with cleared as (update searches set ip_hash = null where ${where}
          returning 1) select count(*)::int as n from cleared`);
    return (result.rows[0] as { n: number }).n;
  });
}
