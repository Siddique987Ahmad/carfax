import { type Db, reportCarIds, schema, withSystem } from '@carfax/db';
import { FLAG_CODES, FLAG_DESCRIPTIONS, type FlagCode } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import { distanceKmBetween } from './garages.service';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';
import { StorageService } from '../storage/storage.module';

export interface FlaggedQuery {
  code?: FlagCode;
  garageId?: string;
  city?: string;
  page: number;
  pageSize: number;
}

/**
 * The flagged-jobs queue (admin/09): jobs with status `flagged`, each with its open flags, oldest
 * flag first, because a flagged job is kept out of reports until someone reviews it.
 */
@Injectable()
export class AdminJobsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
  ) {}

  private filter(q: Omit<FlaggedQuery, 'page' | 'pageSize'>): SQL {
    const where: SQL[] = [sql`j.status = 'flagged'`];
    if (q.garageId) where.push(sql`j.garage_id = ${q.garageId}`);
    if (q.city) where.push(sql`g.city = ${q.city}`);
    if (q.code)
      where.push(
        sql`exists (select 1 from job_flags f2 where f2.job_id = j.id and f2.code = ${q.code} and f2.resolved_at is null)`,
      );
    return sql.join(where, sql` and `);
  }

  async flagged(q: FlaggedQuery) {
    const result = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select j.id, j.service_date::text as service_date, j.reg_no, j.odometer_km, j.synced_at,
               c.id as car_id, c.make, c.model, c.year,
               g.id as garage_id, g.name as garage_name, g.city,
               f.codes, f.flagged_at,
               count(*) over ()::int as total
        from jobs j
        join garages g on g.id = j.garage_id
        join cars c on c.id = j.car_id
        left join lateral (
          select array_agg(code order by code) as codes, min(created_at) as flagged_at
          from job_flags where job_id = j.id and resolved_at is null
        ) f on true
        where ${this.filter(q)}
        order by coalesce(f.flagged_at, j.synced_at), j.id
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`),
    );
    const rows = result.rows as Record<string, unknown>[];
    const total = rows.length
      ? Number(rows[0]!.total)
      : q.page > 1
        ? (await this.counts(q)).total
        : 0;
    return {
      total,
      items: rows.map((r) => ({
        id: String(r.id),
        serviceDate: String(r.service_date),
        regNo: (r.reg_no as string | null) ?? null,
        odometerKm: r.odometer_km === null ? null : Number(r.odometer_km),
        car: {
          id: String(r.car_id),
          name: [r.make, r.model].filter(Boolean).join(' ') || null,
          year: r.year === null ? null : Number(r.year),
        },
        garage: { id: String(r.garage_id), name: String(r.garage_name), city: String(r.city) },
        codes: ((r.codes as string[] | null) ?? []) as string[],
        // A job flagged before flags were recorded falls back to when it synced.
        flaggedAt: new Date((r.flagged_at ?? r.synced_at) as string).toISOString(),
      })),
    };
  }

  /**
   * How many flagged jobs, in all and per flag code (a job with two flags counts in both), for the
   * tabs and the menu badge. Garage and city filters apply; the code filter doesn't (tabs).
   */
  async counts(q: Omit<FlaggedQuery, 'page' | 'pageSize' | 'code'>) {
    const result = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select count(*)::int as total,
               ${sql.join(
                 FLAG_CODES.map(
                   (code) =>
                     sql`count(*) filter (where exists (
                       select 1 from job_flags f where f.job_id = j.id and f.code = ${code} and f.resolved_at is null
                     ))::int as ${sql.identifier(code)}`,
                 ),
                 sql`, `,
               )}
        from jobs j join garages g on g.id = j.garage_id
        where ${this.filter({ garageId: q.garageId, city: q.city })}`),
    );
    const row = result.rows[0] as Record<string, number>;
    return {
      total: Number(row.total),
      byCode: Object.fromEntries(FLAG_CODES.map((c) => [c, Number(row[c])])) as Record<
        FlagCode,
        number
      >,
    };
  }

  /**
   * Everything to judge one job (admin/10): the job and its work, photos (5-minute signed links to
   * the display and thumbnail versions; never the original here), flags in plain words, the car's
   * mileage timeline with this job in it, earlier decisions, and the next job in the queue.
   */
  async review(id: string) {
    const detail = await withSystem(this.db, async (tx) => {
      const rows = async <T>(query: SQL) => (await tx.execute(query)).rows as T[];
      const [job] = await rows<Record<string, unknown>>(sql`
        select j.*, j.service_date::text as service_date_text, j.next_service_due_date::text as next_due,
               g.name as garage_name, g.city as garage_city, g.status as garage_status,
               g.lat::float8 as garage_lat, g.lng::float8 as garage_lng,
               u.name as created_by_name, c.make, c.model, c.year
        from jobs j join garages g on g.id = j.garage_id join users u on u.id = j.created_by
        join cars c on c.id = j.car_id
        where j.id = ${id}`);
      if (!job) throw new AppError('NOT_FOUND', 404, 'No such job');
      const items = await rows<Record<string, unknown>>(sql`
        select id, work_type, description, part_name, part_price_pkr, labour_price_pkr
        from job_items where job_id = ${id} and deleted_at is null order by created_at`);
      const photos = await rows<Record<string, unknown>>(sql`
        select id, kind, taken_at, ocr_reading, lat::float8 as lat, lng::float8 as lng, gps_accuracy_m,
               uploaded_at, processed_at, thumb_key, display_key, invalid_reason,
               exif_taken_at, exif_lat::float8 as exif_lat, exif_lng::float8 as exif_lng
        from job_photos where job_id = ${id} and deleted_at is null
        order by (kind = 'odometer') desc, taken_at`);
      const flags = await rows<Record<string, unknown>>(sql`
        select f.id, f.code, f.details, f.created_at, f.resolved_at, u.name as resolved_by_name
        from job_flags f left join users u on u.id = f.resolved_by
        where f.job_id = ${id} order by f.resolved_at is not null, f.created_at`);
      const carIds = await reportCarIds(tx, String(job.car_id));
      const timeline = await rows<Record<string, unknown>>(sql`
        select j.id, j.service_date::text as service_date, j.odometer_km, j.status, g.name as garage_name
        from jobs j join garages g on g.id = j.garage_id
        where j.car_id in (${sql.join(
          carIds.map((c) => sql`${c}`),
          sql`, `,
        )})
        order by j.service_date, j.synced_at`);
      const decisions = await rows<Record<string, unknown>>(sql`
        select a.action, a.note, a.created_at, u.name as actor_name, u.phone as actor_phone
        from audit_logs a left join users u on u.id = a.actor_id
        where a.entity = 'job' and a.entity_id = ${id} order by a.created_at desc`);
      const [next] = await rows<{ id: string }>(sql`
        select j.id from jobs j
        left join lateral (
          select min(created_at) as flagged_at from job_flags where job_id = j.id and resolved_at is null
        ) f on true
        where j.status = 'flagged' and j.id <> ${id}
        order by coalesce(f.flagged_at, j.synced_at), j.id limit 1`);
      return { job, items, photos, flags, timeline, decisions, next: next?.id ?? null };
    });

    const { job } = detail;
    const pin =
      job.garage_lat !== null && job.garage_lng !== null
        ? { lat: Number(job.garage_lat), lng: Number(job.garage_lng) }
        : null;
    const sign = (key: unknown) =>
      key ? this.storage.signDownload(this.storage.photosBucket, String(key), 300) : null;
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

    return {
      id: String(job.id),
      status: String(job.status),
      serviceDate: String(job.service_date_text),
      regNo: (job.reg_no as string | null) ?? null,
      odometerKm: num(job.odometer_km),
      odometerNotWorking: Boolean(job.odometer_not_working),
      totalPkr: num(job.total_pkr),
      notes: (job.notes as string | null) ?? null,
      excludedFromReports: Boolean(job.excluded_from_reports),
      loggedAt: iso(job.device_created_at)!,
      syncedAt: iso(job.synced_at)!,
      createdBy: (job.created_by_name as string | null) ?? null,
      car: {
        id: String(job.car_id),
        name: [job.make, job.model].filter(Boolean).join(' ') || null,
        year: num(job.year),
      },
      garage: {
        id: String(job.garage_id),
        name: String(job.garage_name),
        city: String(job.garage_city),
        status: String(job.garage_status),
      },
      items: detail.items.map((i) => ({
        id: String(i.id),
        workType: String(i.work_type),
        description: (i.description as string | null) ?? null,
        partName: (i.part_name as string | null) ?? null,
        partPricePkr: num(i.part_price_pkr),
        labourPricePkr: num(i.labour_price_pkr),
      })),
      photos: await Promise.all(
        detail.photos.map(async (p) => {
          const at =
            p.lat !== null && p.lng !== null ? { lat: Number(p.lat), lng: Number(p.lng) } : null;
          return {
            id: String(p.id),
            kind: p.kind as 'odometer' | 'before' | 'after',
            takenAt: iso(p.taken_at)!,
            ocrReading: num(p.ocr_reading),
            location: at,
            distanceFromGarageKm:
              pin && at ? Math.round(distanceKmBetween(pin, at) * 10) / 10 : null,
            exifTakenAt: iso(p.exif_taken_at),
            state: (p.invalid_reason
              ? 'invalid'
              : p.processed_at
                ? 'ready'
                : p.uploaded_at
                  ? 'processing'
                  : 'not_uploaded') as 'invalid' | 'ready' | 'processing' | 'not_uploaded',
            invalidReason: (p.invalid_reason as string | null) ?? null,
            displayUrl: await sign(p.display_key),
            thumbUrl: await sign(p.thumb_key),
          };
        }),
      ),
      flags: detail.flags.map((f) => ({
        id: String(f.id),
        code: String(f.code),
        description: FLAG_DESCRIPTIONS[f.code as FlagCode] ?? String(f.code),
        details: (f.details as Record<string, unknown> | null) ?? null,
        raisedAt: iso(f.created_at)!,
        resolvedAt: iso(f.resolved_at),
        resolvedBy: (f.resolved_by_name as string | null) ?? null,
      })),
      carTimeline: detail.timeline.map((t) => ({
        jobId: String(t.id),
        serviceDate: String(t.service_date),
        odometerKm: num(t.odometer_km),
        status: String(t.status),
        garage: String(t.garage_name),
        isThisJob: String(t.id) === id,
      })),
      decisions: detail.decisions.map((d) => ({
        action: String(d.action),
        note: (d.note as string | null) ?? null,
        at: iso(d.created_at)!,
        by: (d.actor_name as string | null) ?? (d.actor_phone as string | null) ?? null,
      })),
      nextFlaggedJobId: detail.next,
    };
  }

  /** A 5-minute link to a photo's untouched original (the evidence), only when ops asks. Audited. */
  async originalPhotoUrl(actorId: string, jobId: string, photoId: string) {
    const [photo] = await withSystem(this.db, (tx) =>
      tx
        .select({
          storageKey: schema.jobPhotos.storageKey,
          uploadedAt: schema.jobPhotos.uploadedAt,
        })
        .from(schema.jobPhotos)
        .where(and(eq(schema.jobPhotos.id, photoId), eq(schema.jobPhotos.jobId, jobId))),
    );
    if (!photo) throw new AppError('NOT_FOUND', 404, 'No such photo');
    if (!photo.uploadedAt || !photo.storageKey)
      throw new AppError('NOT_FOUND', 404, 'This photo was never uploaded');
    await withSystem(this.db, (tx) =>
      tx.insert(schema.auditLogs).values({
        actorId,
        action: 'photo.view_original',
        entity: 'job',
        entityId: jobId,
        after: { photoId },
      }),
    );
    return {
      url: await this.storage.signDownload(this.storage.photosBucket, photo.storageKey, 300),
      expiresInSeconds: 300,
    };
  }

  /**
   * Approve or reject a flagged (or not yet checked) job, with a note (admin/10). One transaction:
   * the status, every open flag resolved by this person (so the automatic checks never re-open the
   * decision, workers/02), and the audit entry the garage sees as a review note. A corrected
   * reading on approval is a separate `job.correct` note, so the garage is told; the car's other
   * jobs are then re-checked, since the change can clear or create mileage drops.
   */
  async decide(
    actorId: string,
    id: string,
    input: { decision: 'approve' | 'reject'; note: string; correctedOdometerKm?: number },
  ) {
    const result = await withSystem(this.db, async (tx) => {
      const [job] = await tx
        .select({
          status: schema.jobs.status,
          carId: schema.jobs.carId,
          odometerKm: schema.jobs.odometerKm,
        })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, id))
        .for('update');
      if (!job) throw new AppError('NOT_FOUND', 404, 'No such job');
      if (job.status !== 'flagged' && job.status !== 'submitted') {
        throw new AppError('CONFLICT', 409, `This job is already ${job.status}`, {
          status: job.status,
        });
      }
      const status = input.decision === 'approve' ? ('approved' as const) : ('rejected' as const);
      const corrected =
        input.decision === 'approve' &&
        input.correctedOdometerKm !== undefined &&
        input.correctedOdometerKm !== job.odometerKm;
      const now = new Date();
      await tx
        .update(schema.jobs)
        .set({
          status,
          ...(corrected
            ? { odometerKm: input.correctedOdometerKm, odometerNotWorking: false }
            : {}),
        })
        .where(eq(schema.jobs.id, id));
      const resolved = await tx
        .update(schema.jobFlags)
        .set({ resolvedAt: now, resolvedBy: actorId })
        .where(and(eq(schema.jobFlags.jobId, id), isNull(schema.jobFlags.resolvedAt)))
        .returning({ code: schema.jobFlags.code });
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: `job.${input.decision}`,
        entity: 'job',
        entityId: id,
        note: input.note,
        before: { status: job.status },
        after: { status, resolvedFlags: resolved.map((r) => r.code) },
      });
      if (corrected) {
        const fmt = (n: number | null) => (n === null ? 'none' : `${n.toLocaleString('en-PK')} km`);
        await tx.insert(schema.auditLogs).values({
          actorId,
          action: 'job.correct',
          entity: 'job',
          entityId: id,
          note: `Odometer reading corrected from ${fmt(job.odometerKm)} to ${fmt(input.correctedOdometerKm!)}.`,
          before: { odometerKm: job.odometerKm },
          after: { odometerKm: input.correctedOdometerKm },
        });
      }
      return { status, corrected, carId: job.carId, resolvedFlags: resolved.length };
    });
    if (result.corrected) await this.queue.enqueueCarCheck(result.carId);
    return {
      status: result.status,
      resolvedFlags: result.resolvedFlags,
      odometerCorrected: result.corrected,
    };
  }
}
