import { sql } from 'drizzle-orm';
import type { Tx } from './scope';

/**
 * Which jobs a car history report shows (workers/06), in one place so the report builder and the
 * free preview (api/15) can't disagree: approved jobs that ops didn't exclude (admin/15). Flagged,
 * submitted and rejected jobs never appear. Use with the jobs table aliased as `j`.
 */
export const REPORTABLE_JOB = sql`j.status = 'approved' and not j.excluded_from_reports`;

/**
 * The car a report is about and every car merged into it (admin/13): a report for a car that was
 * later merged follows it to the car it became, and includes the history of the duplicates.
 * Returns the root car first, or [] if the car doesn't exist.
 */
export async function reportCarIds(tx: Tx, carId: string): Promise<string[]> {
  const rows = (
    await tx.execute(sql`
      with recursive up as (
        select id, merged_into_id, 0 as depth from cars where id = ${carId}
        union all
        select c.id, c.merged_into_id, up.depth + 1 from cars c join up on c.id = up.merged_into_id
        where up.depth < 20
      ), root as (
        select id from up where merged_into_id is null limit 1
      ), down as (
        select id, 0 as depth from root
        union all
        select c.id, down.depth + 1 from cars c join down on c.merged_into_id = down.id
        where down.depth < 20
      )
      select id from down order by depth, id`)
  ).rows as { id: string }[];
  return rows.map((r) => r.id);
}

/** How many records a report for this car would show: for the free preview's range (web/07). */
export async function countReportRecords(tx: Tx, carId: string): Promise<number> {
  const ids = await reportCarIds(tx, carId);
  if (!ids.length) return 0;
  const [row] = (
    await tx.execute(sql`
      select count(*)::int as n from jobs j
      where j.car_id in ${ids} and ${REPORTABLE_JOB}`)
  ).rows as { n: number }[];
  return row!.n;
}
