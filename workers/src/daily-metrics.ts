import { type Db, withSystem, writeDailyMetrics } from '@carfax/db';

/** A date in Pakistan as YYYY-MM-DD, `daysBack` days before `now`. */
export function pakistanDate(now: Date, daysBack = 0): string {
  const local = new Date(now.getTime() + 5 * 3_600_000 - daysBack * 86_400_000);
  return local.toISOString().slice(0, 10);
}

/**
 * Writes the product metrics (admin/16) for each of the last `days` days, ending yesterday in
 * Pakistan (today isn't over yet). Rerunning overwrites, so the backfill can be repeated.
 */
export async function writeMetricsForDays(db: Db, days: number, now = new Date()) {
  let rows = 0;
  for (let back = days; back >= 1; back--) {
    const date = pakistanDate(now, back);
    rows += await withSystem(db, (tx) => writeDailyMetrics(tx, date));
  }
  return { days, rows, through: pakistanDate(now, 1) };
}
