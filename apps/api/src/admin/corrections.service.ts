import { type Db, schema, type Tx, withSystem } from '@carfax/db';
import {
  type CorrectionRequest,
  normaliseChassisNo,
  normaliseRegNo,
  type WorkType,
} from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

export interface CarEdit {
  make?: string | null;
  model?: string | null;
  year?: number | null;
  chassisNo?: string | null;
  regNo?: string;
}

export interface JobItemInput {
  workType: WorkType;
  description?: string;
  partName?: string;
  partPricePkr?: number;
  labourPricePkr?: number;
}

export interface JobEdit {
  /** null: the odometer wasn't working. */
  odometerKm?: number | null;
  serviceDate?: string;
  items?: JobItemInput[];
}

const pakistanToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

/** A proposal from the garage (api/08b) as a job edit. */
export function proposalToEdit(p: NonNullable<CorrectionRequest['proposed']>): JobEdit {
  return {
    ...(p.odometerNotWorking
      ? { odometerKm: null }
      : p.odometerKm !== undefined
        ? { odometerKm: p.odometerKm }
        : {}),
    ...(p.serviceDate ? { serviceDate: p.serviceDate } : {}),
    ...(p.items ? { items: p.items } : {}),
  };
}

/**
 * Corrections by ops (admin/12): a small allowlist of car and job fields, each edit with a note
 * and an audit entry holding only the changed fields, before and after, in the same transaction.
 * The car's flag checks run again afterwards (workers/02), since a corrected reading or date can
 * create or clear a mileage drop.
 */
@Injectable()
export class AdminCorrectionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly queue: QueueService,
  ) {}

  async editCar(actorId: string, id: string, edit: CarEdit, note: string) {
    const result = await withSystem(this.db, async (tx) => {
      const [car] = await tx.select().from(schema.cars).where(eq(schema.cars.id, id)).for('update');
      if (!car) throw new AppError('NOT_FOUND', 404, 'No such car');
      if (car.mergedIntoId)
        throw new AppError('CONFLICT', 409, 'This car was merged; edit the car it became', {
          carId: car.mergedIntoId,
        });
      const [plate] = await tx
        .select()
        .from(schema.carRegistrations)
        .where(and(eq(schema.carRegistrations.carId, id), isNull(schema.carRegistrations.validTo)));
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const set: Partial<typeof schema.cars.$inferInsert> = {};
      for (const key of ['make', 'model', 'year'] as const) {
        if (edit[key] !== undefined && edit[key] !== car[key]) {
          before[key] = car[key];
          after[key] = edit[key];
          (set as Record<string, unknown>)[key] = edit[key];
        }
      }
      if (edit.chassisNo !== undefined) {
        const chassis = edit.chassisNo === null ? null : normaliseChassisNo(edit.chassisNo);
        if (edit.chassisNo !== null && !chassis)
          throw new AppError('VALIDATION_FAILED', 400, 'That is not a chassis number');
        if (chassis !== car.chassisNo) {
          if (chassis) {
            const [other] = await tx
              .select({ id: schema.cars.id })
              .from(schema.cars)
              .where(and(eq(schema.cars.chassisNo, chassis), ne(schema.cars.id, id)));
            if (other)
              throw new AppError(
                'MERGE_INSTEAD',
                409,
                'Another car has this chassis number: merge the two cars instead',
                { carId: other.id, field: 'chassisNo' },
              );
          }
          before.chassisNo = car.chassisNo;
          after.chassisNo = chassis;
          set.chassisNo = chassis;
        }
      }
      let newPlate: string | null = null;
      if (edit.regNo !== undefined) {
        newPlate = normaliseRegNo(edit.regNo);
        if (!newPlate) throw new AppError('VALIDATION_FAILED', 400, 'That is not a plate');
        if (newPlate === plate?.regNo) newPlate = null;
        else {
          const [other] = await tx
            .select({ carId: schema.carRegistrations.carId })
            .from(schema.carRegistrations)
            .where(
              and(
                eq(schema.carRegistrations.regNo, newPlate),
                isNull(schema.carRegistrations.validTo),
              ),
            );
          if (other)
            throw new AppError(
              'MERGE_INSTEAD',
              409,
              'Another car has this plate: merge the two cars instead',
              { carId: other.carId, field: 'regNo' },
            );
          before.regNo = plate?.regNo ?? null;
          after.regNo = newPlate;
        }
      }
      if (Object.keys(after).length === 0)
        throw new AppError('BAD_REQUEST', 400, 'Nothing to change: every value is the same');

      if (Object.keys(set).length)
        await tx.update(schema.cars).set(set).where(eq(schema.cars.id, id));
      if (newPlate) {
        // The wrong plate is kept as history, ended as a correction, so old searches still work.
        if (plate)
          await tx
            .update(schema.carRegistrations)
            .set({ validTo: new Date(), endedReason: 'correction' })
            .where(eq(schema.carRegistrations.id, plate.id));
        await tx.insert(schema.carRegistrations).values({ carId: id, regNo: newPlate });
      }
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'car.edit',
        entity: 'car',
        entityId: id,
        note,
        before,
        after,
      });
      return { changed: Object.keys(after) };
    });
    await this.queue.enqueueCarCheck(id);
    return result;
  }

  /** Applies a job edit inside a transaction; the caller queues the car check after commit. */
  async applyJobEdit(tx: Tx, actorId: string, id: string, edit: JobEdit, note: string) {
    const [job] = await tx.select().from(schema.jobs).where(eq(schema.jobs.id, id)).for('update');
    if (!job) throw new AppError('NOT_FOUND', 404, 'No such job');
    if (job.status === 'draft')
      throw new AppError('CONFLICT', 409, 'A draft is still on the garage’s phone');
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const set: Partial<typeof schema.jobs.$inferInsert> = {};

    if (edit.odometerKm !== undefined) {
      const was = job.odometerNotWorking ? null : job.odometerKm;
      if (edit.odometerKm !== was) {
        before.odometerKm = was;
        after.odometerKm = edit.odometerKm;
        set.odometerKm = edit.odometerKm;
        set.odometerNotWorking = edit.odometerKm === null;
      }
    }
    if (edit.serviceDate !== undefined && edit.serviceDate !== job.serviceDate) {
      if (edit.serviceDate > pakistanToday())
        throw new AppError('VALIDATION_FAILED', 400, 'The service date can’t be in the future');
      before.serviceDate = job.serviceDate;
      after.serviceDate = edit.serviceDate;
      set.serviceDate = edit.serviceDate;
    }
    if (edit.items !== undefined) {
      const current = await tx
        .select({
          workType: schema.jobItems.workType,
          description: schema.jobItems.description,
          partName: schema.jobItems.partName,
          partPricePkr: schema.jobItems.partPricePkr,
          labourPricePkr: schema.jobItems.labourPricePkr,
        })
        .from(schema.jobItems)
        .where(and(eq(schema.jobItems.jobId, id), isNull(schema.jobItems.deletedAt)))
        .orderBy(schema.jobItems.createdAt);
      const clean = (i: JobItemInput) => ({
        workType: i.workType,
        description: i.description ?? null,
        partName: i.partName ?? null,
        partPricePkr: i.partPricePkr ?? null,
        labourPricePkr: i.labourPricePkr ?? null,
      });
      const next = edit.items.map(clean);
      if (JSON.stringify(current) !== JSON.stringify(next)) {
        before.items = current;
        after.items = next;
        const total = next.reduce((s, i) => s + (i.partPricePkr ?? 0) + (i.labourPricePkr ?? 0), 0);
        before.totalPkr = job.totalPkr;
        after.totalPkr = total;
        set.totalPkr = total;
        // Old lines are soft-deleted, so the garage's phones get the change on their next pull.
        await tx
          .update(schema.jobItems)
          .set({ deletedAt: new Date() })
          .where(and(eq(schema.jobItems.jobId, id), isNull(schema.jobItems.deletedAt)));
        if (next.length)
          await tx.insert(schema.jobItems).values(next.map((i) => ({ ...i, jobId: id })));
      }
    }
    if (Object.keys(after).length === 0) return { carId: job.carId, changed: [] as string[] };
    if (Object.keys(set).length)
      await tx.update(schema.jobs).set(set).where(eq(schema.jobs.id, id));
    else await tx.update(schema.jobs).set({ updatedAt: new Date() }).where(eq(schema.jobs.id, id));
    // `job.correct` notes are shown to the garage on the job (api/10).
    await tx.insert(schema.auditLogs).values({
      actorId,
      action: 'job.correct',
      entity: 'job',
      entityId: id,
      note,
      before,
      after,
    });
    return { carId: job.carId, changed: Object.keys(after).filter((k) => k !== 'totalPkr') };
  }

  async editJob(actorId: string, id: string, edit: JobEdit, note: string) {
    const result = await withSystem(this.db, (tx) =>
      this.applyJobEdit(tx, actorId, id, edit, note),
    );
    if (!result.changed.length)
      throw new AppError('BAD_REQUEST', 400, 'Nothing to change: every value is the same');
    await this.queue.enqueueCarCheck(result.carId);
    return { changed: result.changed };
  }

  /** Garage correction requests (api/08b), open ones oldest first. */
  async requests(status: 'open' | 'approved' | 'rejected', page: number, pageSize: number) {
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select r.id, r.message, r.proposed, r.status, r.decision_note, r.created_at, r.decided_at,
               u.name as requested_by, d.name as decided_by,
               g.id as garage_id, g.name as garage_name, g.city,
               j.id as job_id, j.car_id, j.service_date::text as service_date, j.reg_no,
               case when j.odometer_not_working then null else j.odometer_km end as odometer_km,
               j.status as job_status,
               array(select i.work_type from job_items i
                 where i.job_id = j.id and i.deleted_at is null order by i.created_at) as work_types,
               count(*) over ()::int as total
        from job_correction_requests r
        join jobs j on j.id = r.job_id join garages g on g.id = r.garage_id
        join users u on u.id = r.requested_by left join users d on d.id = r.decided_by
        where r.status = ${status}
        order by ${status === 'open' ? sql`r.created_at` : sql`r.decided_at desc`}, r.id
        limit ${pageSize} offset ${(page - 1) * pageSize}`),
    );
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      total: rows.length ? Number(rows[0]!.total) : 0,
      items: rows.map((r) => ({
        id: String(r.id),
        message: String(r.message),
        proposed: (r.proposed as Record<string, unknown> | null) ?? null,
        status: r.status as 'open' | 'approved' | 'rejected',
        decisionNote: (r.decision_note as string | null) ?? null,
        createdAt: iso(r.created_at)!,
        decidedAt: iso(r.decided_at),
        requestedBy: (r.requested_by as string | null) ?? null,
        decidedBy: (r.decided_by as string | null) ?? null,
        garage: { id: String(r.garage_id), name: String(r.garage_name), city: String(r.city) },
        job: {
          id: String(r.job_id),
          carId: String(r.car_id),
          serviceDate: String(r.service_date),
          regNo: (r.reg_no as string | null) ?? null,
          odometerKm: r.odometer_km === null ? null : Number(r.odometer_km),
          status: String(r.job_status),
          workTypes: r.work_types as string[],
        },
      })),
    };
  }

  /**
   * Approve (apply the proposed values through the same audited edit, the garage's message as the
   * edit's note) or reject (with a reason the garage sees). The garage sees the outcome on its
   * next sync pull.
   */
  async decideRequest(
    actorId: string,
    id: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) {
    const result = await withSystem(this.db, async (tx) => {
      const [request] = await tx
        .select()
        .from(schema.jobCorrectionRequests)
        .where(eq(schema.jobCorrectionRequests.id, id))
        .for('update');
      if (!request) throw new AppError('NOT_FOUND', 404, 'No such correction request');
      if (request.status !== 'open')
        throw new AppError('CONFLICT', 409, `This request was already ${request.status}`);
      let changed: string[] = [];
      let carId: string | null = null;
      if (decision === 'approve' && request.proposed) {
        const applied = await this.applyJobEdit(
          tx,
          actorId,
          request.jobId,
          proposalToEdit(request.proposed as NonNullable<CorrectionRequest['proposed']>),
          `Corrected at the garage’s request: ${request.message}`,
        );
        changed = applied.changed;
        carId = applied.carId;
      }
      const decisionNote = note ?? (decision === 'approve' ? 'Fixed as you asked.' : 'Declined.');
      await tx
        .update(schema.jobCorrectionRequests)
        .set({
          status: decision === 'approve' ? 'approved' : 'rejected',
          decidedBy: actorId,
          decidedAt: new Date(),
          decisionNote,
        })
        .where(eq(schema.jobCorrectionRequests.id, id));
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: `correction.${decision}`,
        entity: 'job',
        entityId: request.jobId,
        note: decisionNote,
        after: { requestId: id, changed },
      });
      return { changed, carId };
    });
    if (result.carId && result.changed.length) await this.queue.enqueueCarCheck(result.carId);
    return { status: decision === 'approve' ? 'approved' : 'rejected', changed: result.changed };
  }
}
