import { type Db, schema, withSystem } from '@carfax/db';
import { normalisePakistanMobile } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq, type SQL, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

/** Photo GPS this far from the garage's pin is a warning sign (admin/08). */
export const FAR_FROM_GARAGE_KM = 2;
export const GARAGE_ACTIONS = ['approve', 'suspend', 'reactivate'] as const;
export type GarageAction = (typeof GARAGE_ACTIONS)[number];
type GarageStatus = 'pending' | 'active' | 'suspended';
/** Which statuses each action may start from, and where it leads. */
const TRANSITIONS: Record<GarageAction, { from: GarageStatus[]; to: GarageStatus }> = {
  approve: { from: ['pending'], to: 'active' },
  suspend: { from: ['pending', 'active'], to: 'suspended' },
  reactivate: { from: ['suspended'], to: 'active' },
};

export const GARAGE_LIST_SORTS = ['newest', 'most_jobs', 'least_active'] as const;
export type GarageListSort = (typeof GARAGE_LIST_SORTS)[number];

export interface GarageListQuery {
  status?: 'pending' | 'active' | 'suspended';
  city?: string;
  q?: string;
  sort: GarageListSort;
  page: number;
  pageSize: number;
}

export interface GarageListRow {
  id: string;
  name: string;
  city: string;
  status: 'pending' | 'active' | 'suspended';
  trustScore: number;
  createdAt: string;
  ownerName: string | null;
  ownerPhone: string;
  jobsLast7Days: number;
  lastJobDate: string | null;
}

/** Days counted as "the last 7 days": today and the 6 before (Pakistan time). */
const ACTIVITY_DAYS = 7;

const ORDER: Record<GarageListSort, SQL> = {
  newest: sql`g.created_at desc, g.id`,
  most_jobs: sql`jobs_last_7_days desc, g.created_at desc, g.id`,
  // Never logged anything first, then the longest silent.
  least_active: sql`last_job_date asc nulls first, g.created_at desc, g.id`,
};

/**
 * Every garage for the ops team (admin/07), with its activity: jobs in the last 7 days and the
 * last job date, from one grouped pass over `jobs` (index jobs_garage_date), not a query per garage.
 */
@Injectable()
export class AdminGaragesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(query: GarageListQuery): Promise<{ items: GarageListRow[]; total: number }> {
    const where: SQL[] = [];
    if (query.status) where.push(sql`g.status = ${query.status}`);
    if (query.city) where.push(sql`g.city = ${query.city}`);
    const q = query.q?.trim();
    if (q) {
      // A phone number in any form (0300…, +92300…, 300 123…) matches the owner's phone.
      const digits = q.replace(/\D/g, '');
      const phone = normalisePakistanMobile(q);
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const phoneMatch = phone
        ? sql`u.phone = ${phone}`
        : digits.length >= 4
          ? sql`u.phone like ${`%${digits.replace(/^0/, '')}%`}`
          : sql`false`;
      where.push(sql`(g.name ilike ${like} or ${phoneMatch})`);
    }
    const filter = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;

    const result = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select g.id, g.name, g.city, g.status, g.trust_score, g.created_at,
               u.name as owner_name, u.phone as owner_phone,
               coalesce(a.jobs_last_7_days, 0)::int as jobs_last_7_days,
               a.last_job_date::text as last_job_date,
               count(*) over ()::int as total
        from garages g
        join users u on u.id = g.owner_id
        left join (
          select garage_id,
                 count(*) filter (
                   where service_date > (now() at time zone 'Asia/Karachi')::date - ${ACTIVITY_DAYS}::int
                 ) as jobs_last_7_days,
                 max(service_date) as last_job_date
          from jobs
          group by garage_id
        ) a on a.garage_id = g.id
        ${filter}
        order by ${ORDER[query.sort]}
        limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`),
    );
    const rows = result.rows as Record<string, unknown>[];
    // Past the last page there are no rows to carry the total: count separately (rare).
    const total = rows.length
      ? Number(rows[0]!.total)
      : query.page > 1
        ? await this.count(filter)
        : 0;
    return {
      total,
      items: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        city: String(r.city),
        status: r.status as GarageListRow['status'],
        trustScore: Number(r.trust_score),
        createdAt: new Date(r.created_at as string).toISOString(),
        ownerName: (r.owner_name as string | null) ?? null,
        ownerPhone: String(r.owner_phone),
        jobsLast7Days: Number(r.jobs_last_7_days),
        lastJobDate: (r.last_job_date as string | null) ?? null,
      })),
    };
  }

  /**
   * One garage for ops (admin/08): profile and owner, staff, activity (30 days by day), recent jobs,
   * where its odometer photos were taken compared with its pin, and its status history.
   */
  async detail(id: string) {
    return withSystem(this.db, async (tx) => {
      const [garage] = await tx
        .select({
          id: schema.garages.id,
          name: schema.garages.name,
          city: schema.garages.city,
          address: schema.garages.address,
          lat: schema.garages.lat,
          lng: schema.garages.lng,
          status: schema.garages.status,
          statusReason: schema.garages.statusReason,
          statusChangedAt: schema.garages.statusChangedAt,
          trustScore: schema.garages.trustScore,
          billSendMethod: schema.garages.billSendMethod,
          reminderSendMethod: schema.garages.reminderSendMethod,
          showNameInReports: schema.garages.showNameInReports,
          createdAt: schema.garages.createdAt,
          ownerId: schema.users.id,
          ownerName: schema.users.name,
          ownerPhone: schema.users.phone,
        })
        .from(schema.garages)
        .innerJoin(schema.users, eq(schema.users.id, schema.garages.ownerId))
        .where(eq(schema.garages.id, id));
      if (!garage) throw new AppError('NOT_FOUND', 404, 'No such garage');

      const rows = async <T>(query: SQL) => (await tx.execute(query)).rows as T[];
      const staff = await rows<Record<string, unknown>>(sql`
        select u.id, u.name, u.phone, m.role, u.is_active, u.last_login_at, m.created_at as joined_at
        from garage_members m join users u on u.id = m.user_id
        where m.garage_id = ${id}
        order by (m.role = 'owner') desc, m.created_at`);
      const [stats] = await rows<Record<string, unknown>>(sql`
        select count(*)::int as total,
               count(*) filter (where service_date > ${today} - 7)::int as last_7_days,
               count(*) filter (where service_date > ${today} - 30)::int as last_30_days,
               count(*) filter (where status = 'flagged')::int as flagged,
               max(service_date)::text as last_job_date
        from jobs where garage_id = ${id}`);
      const perDay = await rows<{ day: string; jobs: number }>(sql`
        select d::date::text as day, count(j.id)::int as jobs
        from generate_series(${today} - 29, ${today}, interval '1 day') d
        left join jobs j on j.garage_id = ${id} and j.service_date = d::date
        group by d order by d`);
      const recentJobs = await rows<Record<string, unknown>>(sql`
        select j.id, j.service_date::text as service_date, j.reg_no, j.status, j.odometer_km,
               j.total_pkr, j.synced_at, c.make, c.model
        from jobs j join cars c on c.id = j.car_id
        where j.garage_id = ${id}
        order by j.service_date desc, j.synced_at desc limit 20`);
      // The phone's GPS, or else the photo's own EXIF position.
      const photos = await rows<Record<string, unknown>>(sql`
        select p.job_id, p.taken_at,
               coalesce(p.lat, p.exif_lat)::float8 as lat, coalesce(p.lng, p.exif_lng)::float8 as lng
        from job_photos p join jobs j on j.id = p.job_id
        where j.garage_id = ${id} and p.kind = 'odometer'
          and coalesce(p.lat, p.exif_lat) is not null and coalesce(p.lng, p.exif_lng) is not null
        order by p.taken_at desc limit 50`);
      const history = await rows<Record<string, unknown>>(sql`
        select a.action, a.note, a.created_at, u.name as actor_name, u.phone as actor_phone
        from audit_logs a left join users u on u.id = a.actor_id
        where a.entity = 'garage' and a.entity_id = ${id}
        order by a.created_at desc limit 50`);

      const pin =
        garage.lat !== null && garage.lng !== null ? { lat: garage.lat, lng: garage.lng } : null;
      const photoPoints = photos.map((p) => {
        const point = { lat: Number(p.lat), lng: Number(p.lng) };
        const distanceKm = pin ? Math.round(distanceKmBetween(pin, point) * 10) / 10 : null;
        return {
          jobId: String(p.job_id),
          takenAt: new Date(p.taken_at as string).toISOString(),
          ...point,
          distanceKm,
          far: distanceKm !== null && distanceKm > FAR_FROM_GARAGE_KM,
        };
      });
      const { ownerId, ownerName, ownerPhone, lat: _lat, lng: _lng, ...profile } = garage;
      return {
        ...profile,
        location: pin,
        statusChangedAt: garage.statusChangedAt?.toISOString() ?? null,
        createdAt: garage.createdAt.toISOString(),
        owner: { id: ownerId, name: ownerName, phone: ownerPhone },
        staff: staff.map((m) => ({
          id: String(m.id),
          name: (m.name as string | null) ?? null,
          phone: String(m.phone),
          role: m.role as 'owner' | 'mechanic',
          isActive: Boolean(m.is_active),
          lastLoginAt: m.last_login_at ? new Date(m.last_login_at as string).toISOString() : null,
          joinedAt: new Date(m.joined_at as string).toISOString(),
        })),
        stats: {
          jobsTotal: Number(stats!.total),
          jobsLast7Days: Number(stats!.last_7_days),
          jobsLast30Days: Number(stats!.last_30_days),
          flaggedJobs: Number(stats!.flagged),
          lastJobDate: (stats!.last_job_date as string | null) ?? null,
        },
        jobsPerDay: perDay.map((d) => ({ date: d.day, jobs: Number(d.jobs) })),
        recentJobs: recentJobs.map((j) => ({
          id: String(j.id),
          serviceDate: String(j.service_date),
          regNo: (j.reg_no as string | null) ?? null,
          car: [j.make, j.model].filter(Boolean).join(' ') || null,
          status: String(j.status),
          odometerKm: j.odometer_km === null ? null : Number(j.odometer_km),
          totalPkr: j.total_pkr === null ? null : Number(j.total_pkr),
        })),
        photoPoints,
        farPhotos: photoPoints.filter((p) => p.far).length,
        history: history.map((h) => ({
          action: String(h.action),
          note: (h.note as string | null) ?? null,
          at: new Date(h.created_at as string).toISOString(),
          by: (h.actor_name as string | null) ?? (h.actor_phone as string | null) ?? null,
        })),
      };
    });
  }

  /**
   * Approve, suspend or reactivate (admin/08), with the reason, in one transaction with its audit
   * entry. The garage sees `statusReason`. The access guard reads the status on every request, so
   * a suspension stops new syncs at once; old jobs stay (reports: admin/15).
   */
  async changeStatus(actorId: string, id: string, action: GarageAction, reason: string) {
    const { from, to } = TRANSITIONS[action];
    return withSystem(this.db, async (tx) => {
      const [garage] = await tx
        .select({ status: schema.garages.status, statusReason: schema.garages.statusReason })
        .from(schema.garages)
        .where(eq(schema.garages.id, id))
        .for('update');
      if (!garage) throw new AppError('NOT_FOUND', 404, 'No such garage');
      if (!from.includes(garage.status)) {
        throw new AppError('CONFLICT', 409, `A ${garage.status} garage can't be ${action}d`, {
          status: garage.status,
        });
      }
      const now = new Date();
      await tx
        .update(schema.garages)
        .set({ status: to, statusReason: reason, statusChangedAt: now })
        .where(eq(schema.garages.id, id));
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: `garage.${action}`,
        entity: 'garage',
        entityId: id,
        note: reason,
        before: { status: garage.status, statusReason: garage.statusReason },
        after: { status: to, statusReason: reason },
      });
      return { status: to, statusReason: reason, statusChangedAt: now.toISOString() };
    });
  }

  private async count(filter: SQL): Promise<number> {
    const result = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select count(*)::int as n from garages g join users u on u.id = g.owner_id ${filter}`),
    );
    return Number((result.rows[0] as { n: number }).n);
  }
}

/** Today in Pakistan, as SQL (service dates are local dates). */
const today = sql`(now() at time zone 'Asia/Karachi')::date`;

/** Great-circle distance (haversine), in km. */
export function distanceKmBetween(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
