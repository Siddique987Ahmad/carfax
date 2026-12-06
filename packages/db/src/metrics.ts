import { ALL_CITIES, type Metric } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import { REPORTABLE_JOB } from './reports';
import * as schema from './schema/index';
import type { Tx } from './scope';

export interface MetricRow {
  date: string;
  city: string;
  metric: Metric;
  value: number | null;
}

/**
 * The product metrics for one day (admin/16), for every city with a garage and for 'all'. Each
 * metric is one plain query, so it can be checked by hand. Windows end on `date` (Pakistan dates):
 * 7 days for activity, 30 for photos and buyers, 90 for reminder windows that closed.
 * `report_search_hit_rate`: share of public searches (api/15) in 30 days that found a record;
 * country-wide only, null with no searches.
 */
export async function computeDailyMetrics(tx: Tx, date: string): Promise<MetricRow[]> {
  const d = sql`${date}::date`;
  const inCity = sql`(c.city = ${ALL_CITIES} or g.city = c.city)`;
  const { rows } = await tx.execute(sql`
    with cities as (
      select distinct city from garages union select ${ALL_CITIES}
    )
    select c.city,
      (select count(distinct j.garage_id) from jobs j join garages g on g.id = j.garage_id
        where ${inCity} and j.status <> 'draft'
          and j.service_date between ${d} - 6 and ${d})::float8 as active_garages,
      (select count(*)::float8 / nullif(count(distinct j.garage_id), 0)
        from jobs j join garages g on g.id = j.garage_id
        where ${inCity} and j.status <> 'draft'
          and j.service_date between ${d} - 6 and ${d}) as jobs_per_garage_week,
      (select avg(case when exists (
                 select 1 from job_photos p where p.job_id = j.id and p.kind = 'odometer'
                   and p.uploaded_at is not null and p.deleted_at is null) then 1.0 else 0.0 end)::float8
        from jobs j join garages g on g.id = j.garage_id
        where ${inCity} and j.status <> 'draft' and j.odometer_km is not null
          and not j.odometer_not_working
          and j.service_date between ${d} - 29 and ${d}) as odometer_photo_share,
      (select avg(case when r.outcome = 'returned' then 1.0 else 0.0 end)::float8
        from reminders r join garages g on g.id = r.garage_id
        where ${inCity} and r.outcome is not null
          and r.due_date + 30 between ${d} - 89 and ${d}) as reminder_return_rate,
      (select count(distinct coalesce(o.buyer_id::text, o.buyer_phone))::float8
        from report_orders o
        where c.city = ${ALL_CITIES} and o.price_pkr > 0 and o.status in ('paid', 'delivered')
          and (o.created_at at time zone 'Asia/Karachi')::date between ${d} - 29 and ${d}) as paying_buyers,
      -- Searches have no city (the searcher's isn't known): country-wide only (api/15).
      (select avg(case when s.found then 1.0 else 0.0 end)::float8 from searches s
        where c.city = ${ALL_CITIES}
          and (s.created_at at time zone 'Asia/Karachi')::date between ${d} - 29 and ${d}) as report_search_hit_rate,
      (select count(*)::float8 from (
         select coalesce(car.merged_into_id, car.id) as root,
                (array_agg(g.city order by j.service_date desc))[1] as city
         from jobs j join cars car on car.id = j.car_id join garages g on g.id = j.garage_id
         where ${REPORTABLE_JOB} and j.service_date <= ${d}
         group by 1 having count(*) >= 2) h
        where c.city = ${ALL_CITIES} or h.city = c.city) as cars_with_history,
      (select count(*)::float8 from jobs j join garages g on g.id = j.garage_id
        where ${inCity} and j.status <> 'draft' and j.service_date = ${d}) as jobs
    from cities c`);
  const metrics: Metric[] = [
    'active_garages',
    'jobs_per_garage_week',
    'odometer_photo_share',
    'reminder_return_rate',
    'report_search_hit_rate',
    'paying_buyers',
    'cars_with_history',
    'jobs',
  ];
  return (rows as Record<string, unknown>[]).flatMap((r) =>
    metrics.map((metric) => ({
      date,
      city: String(r.city),
      metric,
      value: r[metric] === null || r[metric] === undefined ? null : Number(r[metric]),
    })),
  );
}

/** Computes and saves one day; a rerun overwrites that day's rows. */
export async function writeDailyMetrics(tx: Tx, date: string): Promise<number> {
  const rows = await computeDailyMetrics(tx, date);
  if (!rows.length) return 0;
  await tx
    .insert(schema.dailyMetrics)
    .values(rows)
    .onConflictDoUpdate({
      target: [schema.dailyMetrics.date, schema.dailyMetrics.city, schema.dailyMetrics.metric],
      set: { value: sql`excluded.value`, createdAt: sql`now()` },
    });
  return rows.length;
}
