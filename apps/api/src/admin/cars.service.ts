import { type Db, REPORTABLE_JOB, reportCarIds, withSystem } from '@carfax/db';
import { identifierSearchKey } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { UNDO_DAYS } from '../cars/car-merge.service';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Fewer characters match too much of the table to be useful. */
export const MIN_SEARCH_LENGTH = 3;
export const SEARCH_LIMIT = 50;

/**
 * Car search and detail for the team (admin/11). Never reads customers, job notes or prices:
 * support answers car questions without anyone's name or phone.
 */
@Injectable()
export class AdminCarsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Cars whose current or past plate, or chassis number, contains the search (normalised the same
   * way as stored values). A plate match says whether the car has the plate now or had it before.
   */
  async search(q: string) {
    const key = identifierSearchKey(q);
    if (key.length < MIN_SEARCH_LENGTH) return { items: [], query: key };
    const like = `%${key.replace(/[%_\\]/g, '')}%`;
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        with hits as (
          select r.car_id, r.reg_no as matched_reg_no, r.valid_from, r.valid_to, false as by_chassis
          from car_registrations r where r.reg_no ilike ${like}
          union all
          select c.id, null, null, null, true from cars c where c.chassis_no ilike ${like}
        )
        select h.car_id, h.matched_reg_no, h.valid_from, h.valid_to, h.by_chassis,
               c.make, c.model, c.year, c.chassis_no, c.merged_into_id,
               (select reg_no from car_registrations cr where cr.car_id = c.id and cr.valid_to is null
                 limit 1) as current_reg_no,
               (select count(*)::int from jobs j where j.car_id = c.id) as jobs,
               (select max(service_date)::text from jobs j where j.car_id = c.id) as last_job_date
        from hits h join cars c on c.id = h.car_id
        -- Exact matches first, then a plate a car has now, then the most recent.
        order by (h.matched_reg_no = ${key} or c.chassis_no = ${key}) desc,
                 (h.valid_to is null) desc, h.valid_to desc nulls first, c.id
        limit ${SEARCH_LIMIT}`),
    );
    return {
      query: key,
      items: rows.map((r) => ({
        carId: String(r.car_id),
        name: [r.make, r.model].filter(Boolean).join(' ') || null,
        year: num(r.year),
        chassisNo: str(r.chassis_no),
        currentRegNo: str(r.current_reg_no),
        match: r.by_chassis
          ? { kind: 'chassis' as const, regNo: null, current: true, from: null, to: null }
          : {
              kind: 'plate' as const,
              regNo: String(r.matched_reg_no),
              current: r.valid_to === null,
              from: iso(r.valid_from),
              to: iso(r.valid_to),
            },
        mergedIntoId: str(r.merged_into_id),
        jobs: Number(r.jobs),
        lastJobDate: str(r.last_job_date),
      })),
    };
  }

  /**
   * Likely duplicates (admin/13): open pairs from api/06 (plate and chassis pointing at different
   * cars), plus current plates one character apart on cars of the same make and model. Merged
   * cars and dismissed pairs are left out.
   */
  async duplicates(limit = 50) {
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        with live as (
          select c.id, c.make, c.model, c.year, c.chassis_no,
                 (select reg_no from car_registrations r where r.car_id = c.id and r.valid_to is null) as reg_no,
                 (select count(*)::int from jobs j where j.car_id = c.id) as jobs
          from cars c where c.merged_into_id is null
        ), pairs as (
          select d.car_id as a, d.other_car_id as b, d.reason, d.created_at
          from car_duplicate_candidates d where d.resolved_at is null
          union
          select x.id, y.id, 'plate_one_character_apart', null
          from live x join live y
            on x.id < y.id and lower(x.make) = lower(y.make) and lower(x.model) = lower(y.model)
           and abs(length(x.reg_no) - length(y.reg_no)) <= 1
           and levenshtein(x.reg_no, y.reg_no) = 1
        )
        select p.reason, p.created_at,
               to_jsonb(x) as a, to_jsonb(y) as b
        from pairs p join live x on x.id = p.a join live y on y.id = p.b
        where not exists (
          select 1 from car_duplicate_candidates d
          where d.reason = 'dismissed'
            and least(d.car_id, d.other_car_id) = least(p.a, p.b)
            and greatest(d.car_id, d.other_car_id) = greatest(p.a, p.b))
        order by p.created_at nulls last, x.id
        limit ${limit}`),
    );
    const car = (c: Record<string, unknown>) => ({
      id: String(c.id),
      name: [c.make, c.model].filter(Boolean).join(' ') || null,
      year: num(c.year),
      regNo: str(c.reg_no),
      chassisNo: str(c.chassis_no),
      jobs: Number(c.jobs),
    });
    return {
      items: rows.map((r) => ({
        reason: String(r.reason),
        a: car(r.a as Record<string, unknown>),
        b: car(r.b as Record<string, unknown>),
      })),
    };
  }

  /**
   * One car: its plates, cars merged into it, and every job (flagged and rejected included), each
   * marked with whether the report would include it, using the report builder's own rule
   * (REPORTABLE_JOB across reportCarIds), so the preview can't disagree with a paid report.
   */
  async detail(id: string) {
    return withSystem(this.db, async (tx) => {
      const rows = async <T>(q: ReturnType<typeof sql>) => (await tx.execute(q)).rows as T[];
      const [car] = await rows<Record<string, unknown>>(sql`
        select id, make, model, year, chassis_no, merged_into_id, created_at from cars where id = ${id}`);
      if (!car) throw new AppError('NOT_FOUND', 404, 'No such car');
      // A merged car shows only its own jobs; the car it became shows everyone's.
      const ids = car.merged_into_id ? [id] : await reportCarIds(tx, id);
      const inIds = sql`(${sql.join(
        ids.map((c) => sql`${c}`),
        sql`, `,
      )})`;
      const registrations = await rows<Record<string, unknown>>(sql`
        select car_id, reg_no, reg_year, valid_from, valid_to, ended_reason
        from car_registrations where car_id in ${inIds}
        order by valid_to desc nulls first, valid_from desc`);
      const merged = await rows<Record<string, unknown>>(sql`
        select c.id, c.chassis_no,
          (select reg_no from car_registrations r where r.car_id = c.id
            order by r.valid_to desc nulls first limit 1) as reg_no
        from cars c where c.id in ${inIds} and c.id <> ${id} order by c.created_at`);
      const jobs = await rows<Record<string, unknown>>(sql`
        select j.id, j.car_id, j.service_date::text as service_date, j.reg_no, j.odometer_km,
               j.odometer_not_working, j.status, j.excluded_from_reports,
               (${REPORTABLE_JOB}) as in_report,
               g.id as garage_id, g.name as garage_name, g.city,
               array(select distinct i.work_type from job_items i
                 where i.job_id = j.id and i.deleted_at is null order by 1) as work_types,
               array(select f.code from job_flags f
                 where f.job_id = j.id and f.resolved_at is null order by f.code) as open_flags
        from jobs j join garages g on g.id = j.garage_id
        where j.car_id in ${inIds}
        order by j.service_date, j.synced_at, j.id`);
      // Changes by the team to this car (and the cars merged into it) and its jobs (admin/12).
      const history = await rows<Record<string, unknown>>(sql`
        select a.id, a.action, a.entity, a.entity_id, a.note, a.before, a.after, a.created_at,
               u.name as actor_name,
               (a.action = 'car.merge' and a.created_at > now() - make_interval(days => ${UNDO_DAYS})
                 and not exists (select 1 from audit_logs u2 where u2.action = 'car.merge_undo'
                   and u2.after->>'mergeAuditId' = a.id::text)) as undoable
        from audit_logs a left join users u on u.id = a.actor_id
        where (a.entity = 'car' and a.entity_id in ${inIds})
           or (a.action like 'car.merge%' and a.after->>'mergeId' = ${id})
           or (a.entity = 'job' and a.entity_id in (select id from jobs where car_id in ${inIds})
               and a.action in ('job.correct', 'job.approve', 'job.reject',
                                'correction.approve', 'correction.reject'))
        order by a.created_at desc, a.id desc
        limit 200`);
      const edited = (entity: string, entityId: string, action: string) => [
        ...new Set(
          history
            .filter(
              (h) => h.entity === entity && String(h.entity_id) === entityId && h.action === action,
            )
            .flatMap((h) => Object.keys((h.after as Record<string, unknown> | null) ?? {})),
        ),
      ];
      // Owner disputes on this car and its merged cars (admin/19).
      const disputes = await rows<Record<string, unknown>>(sql`
        select id, job_id, status, created_at from disputes
        where car_id in ${inIds} order by created_at desc`);
      const [into] = car.merged_into_id
        ? await rows<Record<string, unknown>>(sql`
            select c.id, (select reg_no from car_registrations r where r.car_id = c.id
              and r.valid_to is null limit 1) as reg_no
            from cars c where c.id = ${car.merged_into_id}`)
        : [];

      return {
        id,
        name: [car.make, car.model].filter(Boolean).join(' ') || null,
        make: str(car.make),
        model: str(car.model),
        year: num(car.year),
        chassisNo: str(car.chassis_no),
        createdAt: iso(car.created_at)!,
        editedFields: edited('car', id, 'car.edit'),
        disputes: disputes.map((d) => ({
          id: String(d.id),
          jobId: str(d.job_id),
          status: String(d.status) as 'open' | 'fixed' | 'rejected',
          createdAt: iso(d.created_at)!,
        })),
        mergedInto: into ? { id: String(into.id), regNo: str(into.reg_no) } : null,
        registrations: registrations.map((r) => ({
          regNo: String(r.reg_no),
          regYear: num(r.reg_year),
          from: iso(r.valid_from)!,
          to: iso(r.valid_to),
          endedReason: str(r.ended_reason),
          fromMergedCar: String(r.car_id) !== id,
        })),
        mergedCars: merged.map((m) => ({
          id: String(m.id),
          regNo: str(m.reg_no),
          chassisNo: str(m.chassis_no),
        })),
        jobs: jobs.map((j) => ({
          id: String(j.id),
          carId: String(j.car_id),
          serviceDate: String(j.service_date),
          regNo: str(j.reg_no),
          odometerKm: j.odometer_not_working ? null : num(j.odometer_km),
          status: String(j.status),
          excludedFromReports: Boolean(j.excluded_from_reports),
          inReport: Boolean(j.in_report),
          garage: { id: String(j.garage_id), name: String(j.garage_name), city: String(j.city) },
          workTypes: j.work_types as string[],
          openFlags: j.open_flags as string[],
          editedFields: edited('job', String(j.id), 'job.correct').filter((k) => k !== 'totalPkr'),
        })),
        history: history.map((h) => ({
          id: Number(h.id),
          undoable: Boolean(h.undoable),
          action: String(h.action),
          entity: h.entity as 'car' | 'job',
          entityId: String(h.entity_id),
          note: str(h.note),
          before: (h.before as Record<string, unknown> | null) ?? null,
          after: (h.after as Record<string, unknown> | null) ?? null,
          at: iso(h.created_at)!,
          by: str(h.actor_name),
        })),
      };
    });
  }
}
