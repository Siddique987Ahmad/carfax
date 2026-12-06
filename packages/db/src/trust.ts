import { type GarageRiskStats, TRUST_WINDOW_DAYS } from '@carfax/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from './scope';

/** Over 2 km from the garage's pin, an odometer photo is a warning sign (admin/08). */
const FAR_KM = 2;

/**
 * Each garage's activity over the last TRUST_WINDOW_DAYS days, by sync time (admin/15), the input
 * to `trustScore` in @carfax/shared. One query for every garage that isn't suspended (or just
 * `garageIds`). Photo location: the phone's GPS, else the photo's EXIF.
 */
export async function garageRiskStats(
  tx: Tx,
  opts: { now?: Date; garageIds?: string[] } = {},
): Promise<Map<string, GarageRiskStats>> {
  const since = new Date((opts.now ?? new Date()).getTime() - TRUST_WINDOW_DAYS * 86_400_000);
  const only = opts.garageIds?.length
    ? sql`and g.id in (${sql.join(
        opts.garageIds.map((id) => sql`${id}`),
        sql`, `,
      )})`
    : sql`and g.status <> 'suspended'`;
  const { rows } = await tx.execute(sql`
    with recent as (
      select j.id, j.garage_id, j.car_id, j.status, j.odometer_km, j.odometer_not_working
      from jobs j join garages g on g.id = j.garage_id
      where j.status <> 'draft' and j.synced_at >= ${since} ${only}
    ), photos as (
      select r.garage_id,
             2 * 6371 * asin(sqrt(
               power(sin(radians(coalesce(p.lat, p.exif_lat) - g.lat) / 2), 2) +
               cos(radians(g.lat)) * cos(radians(coalesce(p.lat, p.exif_lat))) *
               power(sin(radians(coalesce(p.lng, p.exif_lng) - g.lng) / 2), 2))) as km
      from recent r join job_photos p on p.job_id = r.id and p.kind = 'odometer' and p.deleted_at is null
      join garages g on g.id = r.garage_id
      where coalesce(p.lat, p.exif_lat) is not null and g.lat is not null
    )
    select g.id,
      (select count(*)::int from recent r where r.garage_id = g.id) as jobs,
      (select count(*)::int from recent r where r.garage_id = g.id and r.status = 'rejected') as rejected,
      (select count(*)::int from recent r where r.garage_id = g.id
         and exists (select 1 from job_flags f where f.job_id = r.id)) as flagged,
      (select count(*)::int from recent r where r.garage_id = g.id
         and r.odometer_km is not null and not r.odometer_not_working
         and not exists (select 1 from job_photos p where p.job_id = r.id and p.kind = 'odometer'
                           and p.uploaded_at is not null and p.deleted_at is null)) as no_photo,
      (select count(*)::int from photos p where p.garage_id = g.id) as photos_with_location,
      (select count(*)::int from photos p where p.garage_id = g.id and p.km > ${FAR_KM}) as far_photos,
      coalesce((select max(n) from (select count(*)::int as n from recent r
         where r.garage_id = g.id group by r.car_id) c), 0) as top_car_jobs
    from garages g
    where true ${only}`);
  return new Map(
    (rows as Record<string, unknown>[]).map((r) => [
      String(r.id),
      {
        jobs: Number(r.jobs),
        rejected: Number(r.rejected),
        flagged: Number(r.flagged),
        noPhoto: Number(r.no_photo),
        photosWithLocation: Number(r.photos_with_location),
        farPhotos: Number(r.far_photos),
        topCarJobs: Number(r.top_car_jobs),
      },
    ]),
  );
}
