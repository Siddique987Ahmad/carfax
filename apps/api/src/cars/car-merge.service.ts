import { type Db, schema, type Tx, withSystem } from '@carfax/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

/** A merge can be undone for this long (admin/13). */
export const UNDO_DAYS = 30;

/** What a merge moved, kept in its audit entry so it can be undone exactly. */
interface MergeRecord {
  keepId: string;
  mergeId: string;
  jobs: string[];
  reminders: string[];
  reportOrders: string[];
  /** Every registration that moved, with its state before the merge. */
  registrations: { id: string; validTo: string | null; endedReason: string | null }[];
  chassisMoved: string | null;
  /** Fields of the kept car that were empty and filled from the merged one. */
  filled: Record<string, unknown>;
  candidates: string[];
}

const isUniqueViolation = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e.cause?.code ?? e.code) === '23505';
};

/**
 * Merging duplicate cars (admin/13), one transaction each way. Nothing is deleted: the merged car
 * keeps `merged_into_id`, so old links, aliases (api/06) and report orders still resolve to the
 * kept car. Built here, next to CarIdentityService, so sync can use it too.
 */
@Injectable()
export class CarMergeService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly queue: QueueService,
  ) {}

  private async lockCar(tx: Tx, id: string) {
    const [car] = await tx.select().from(schema.cars).where(eq(schema.cars.id, id)).for('update');
    if (!car) throw new AppError('NOT_FOUND', 404, 'No such car', { carId: id });
    return car;
  }

  async merge(actorId: string, keepId: string, mergeId: string, note: string) {
    if (keepId === mergeId) throw new AppError('BAD_REQUEST', 400, 'Pick two different cars');
    const auditId = await withSystem(this.db, async (tx) => {
      // Lock in id order, so two merges of the same pair can't deadlock.
      const [a, b] = [keepId, mergeId].sort();
      const locked = { [a!]: await this.lockCar(tx, a!), [b!]: await this.lockCar(tx, b!) };
      const keep = locked[keepId]!;
      const gone = locked[mergeId]!;
      if (keep.mergedIntoId || gone.mergedIntoId)
        throw new AppError('CONFLICT', 409, 'One of these cars was already merged');
      if (keep.chassisNo && gone.chassisNo && keep.chassisNo !== gone.chassisNo)
        throw new AppError(
          'CONFLICT',
          409,
          'The two cars have different chassis numbers: they are different cars',
        );

      const ids = <T extends { id: string }>(rows: T[]) => rows.map((r) => r.id);
      const jobs = ids(
        await tx
          .update(schema.jobs)
          .set({ carId: keepId })
          .where(eq(schema.jobs.carId, mergeId))
          .returning({ id: schema.jobs.id }),
      );
      const reminders = ids(
        await tx
          .update(schema.reminders)
          .set({ carId: keepId })
          .where(eq(schema.reminders.carId, mergeId))
          .returning({ id: schema.reminders.id }),
      );
      const reportOrders = ids(
        await tx
          .update(schema.reportOrders)
          .set({ carId: keepId })
          .where(eq(schema.reportOrders.carId, mergeId))
          .returning({ id: schema.reportOrders.id }),
      );

      // Plates: all of them move; if both cars have a current plate, the kept car's stays current
      // and the other is ended as a correction.
      const regs = await tx
        .select()
        .from(schema.carRegistrations)
        .where(eq(schema.carRegistrations.carId, mergeId));
      const [keepCurrent] = await tx
        .select({ id: schema.carRegistrations.id })
        .from(schema.carRegistrations)
        .where(
          and(eq(schema.carRegistrations.carId, keepId), isNull(schema.carRegistrations.validTo)),
        );
      const now = new Date();
      for (const r of regs) {
        const end = keepCurrent && r.validTo === null;
        await tx
          .update(schema.carRegistrations)
          .set({
            carId: keepId,
            ...(end ? { validTo: now, endedReason: 'correction' as const } : {}),
          })
          .where(eq(schema.carRegistrations.id, r.id));
      }

      const filled: Record<string, unknown> = {};
      for (const key of ['make', 'model', 'year'] as const)
        if (keep[key] === null && gone[key] !== null) filled[key] = gone[key];
      const chassisMoved = !keep.chassisNo && gone.chassisNo ? gone.chassisNo : null;
      // The chassis is unique: clear it on the merged car before giving it to the kept one.
      await tx
        .update(schema.cars)
        .set({ mergedIntoId: keepId, ...(chassisMoved ? { chassisNo: null } : {}) })
        .where(eq(schema.cars.id, mergeId));
      if (chassisMoved || Object.keys(filled).length)
        await tx
          .update(schema.cars)
          .set({ ...filled, ...(chassisMoved ? { chassisNo: chassisMoved } : {}) })
          .where(eq(schema.cars.id, keepId));

      const candidates = ids(
        await tx
          .update(schema.carDuplicateCandidates)
          .set({ resolvedAt: now, resolvedBy: actorId })
          .where(
            and(
              isNull(schema.carDuplicateCandidates.resolvedAt),
              sql`least(${schema.carDuplicateCandidates.carId}, ${schema.carDuplicateCandidates.otherCarId}) = ${a}
                and greatest(${schema.carDuplicateCandidates.carId}, ${schema.carDuplicateCandidates.otherCarId}) = ${b}`,
            ),
          )
          .returning({ id: schema.carDuplicateCandidates.id }),
      );

      const record: MergeRecord = {
        keepId,
        mergeId,
        jobs,
        reminders,
        reportOrders,
        registrations: regs.map((r) => ({
          id: r.id,
          validTo: r.validTo?.toISOString() ?? null,
          endedReason: r.endedReason,
        })),
        chassisMoved,
        filled,
        candidates,
      };
      const [entry] = await tx
        .insert(schema.auditLogs)
        .values({
          actorId,
          action: 'car.merge',
          entity: 'car',
          entityId: keepId,
          note,
          before: { keep, merge: gone },
          after: record,
        })
        .returning({ id: schema.auditLogs.id });
      return { id: entry!.id, moved: { jobs: jobs.length, reportOrders: reportOrders.length } };
    });
    await this.queue.enqueueCarCheck(keepId);
    return { auditId: auditId.id, keepId, mergeId, moved: auditId.moved };
  }

  /** Puts everything a merge moved back, within UNDO_DAYS, if it wasn't undone already. */
  async undo(actorId: string, auditId: number, note: string) {
    const record = await withSystem(this.db, async (tx) => {
      const [entry] = await tx
        .select()
        .from(schema.auditLogs)
        .where(and(eq(schema.auditLogs.id, auditId), eq(schema.auditLogs.action, 'car.merge')));
      if (!entry) throw new AppError('NOT_FOUND', 404, 'No such merge');
      if (Date.now() - entry.createdAt.getTime() > UNDO_DAYS * 86_400_000)
        throw new AppError('CONFLICT', 409, `A merge can only be undone within ${UNDO_DAYS} days`);
      const r = entry.after as MergeRecord;
      // The audit log can't be locked (the app may not update it): locking both cars, in id
      // order, keeps two undos of the same merge from both running.
      const [a, b] = [r.keepId, r.mergeId].sort();
      const locked = { [a!]: await this.lockCar(tx, a!), [b!]: await this.lockCar(tx, b!) };
      const gone = locked[r.mergeId]!;
      const keep = locked[r.keepId]!;
      const [undone] = await tx
        .select({ id: schema.auditLogs.id })
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.action, 'car.merge_undo'),
            sql`${schema.auditLogs.after}->>'mergeAuditId' = ${String(auditId)}`,
          ),
        );
      if (undone) throw new AppError('CONFLICT', 409, 'This merge was already undone');
      if (gone.mergedIntoId !== r.keepId)
        throw new AppError('CONFLICT', 409, 'The merged car has changed since; undo by hand');

      if (r.jobs.length)
        await tx
          .update(schema.jobs)
          .set({ carId: r.mergeId })
          .where(inArray(schema.jobs.id, r.jobs));
      if (r.reminders.length)
        await tx
          .update(schema.reminders)
          .set({ carId: r.mergeId })
          .where(inArray(schema.reminders.id, r.reminders));
      if (r.reportOrders.length)
        await tx
          .update(schema.reportOrders)
          .set({ carId: r.mergeId })
          .where(inArray(schema.reportOrders.id, r.reportOrders));
      // Kept car's fields first (the chassis must be free before it goes back).
      const revert: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(r.filled))
        if (keep[key as keyof typeof keep] === value) revert[key] = null;
      if (r.chassisMoved && keep.chassisNo === r.chassisMoved) revert.chassisNo = null;
      if (Object.keys(revert).length)
        await tx.update(schema.cars).set(revert).where(eq(schema.cars.id, r.keepId));
      try {
        for (const reg of r.registrations)
          await tx
            .update(schema.carRegistrations)
            .set({
              carId: r.mergeId,
              validTo: reg.validTo ? new Date(reg.validTo) : null,
              endedReason: reg.endedReason as 'correction' | null,
            })
            .where(eq(schema.carRegistrations.id, reg.id));
      } catch (e) {
        if (isUniqueViolation(e))
          throw new AppError(
            'CONFLICT',
            409,
            'A plate of the merged car is now on another car; undo by hand',
          );
        throw e;
      }
      await tx
        .update(schema.cars)
        .set({ mergedIntoId: null, ...(r.chassisMoved ? { chassisNo: r.chassisMoved } : {}) })
        .where(eq(schema.cars.id, r.mergeId));
      if (r.candidates.length)
        await tx
          .update(schema.carDuplicateCandidates)
          .set({ resolvedAt: null, resolvedBy: null })
          .where(inArray(schema.carDuplicateCandidates.id, r.candidates));
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'car.merge_undo',
        entity: 'car',
        entityId: r.keepId,
        note,
        after: { mergeAuditId: auditId, keepId: r.keepId, mergeId: r.mergeId },
      });
      return r;
    });
    await this.queue.enqueueCarCheck(record.keepId);
    await this.queue.enqueueCarCheck(record.mergeId);
    return { keepId: record.keepId, mergeId: record.mergeId };
  }

  /** Mark a suggested pair as not the same car. */
  async dismiss(actorId: string, carId: string, otherCarId: string, note: string) {
    await withSystem(this.db, async (tx) => {
      const [a, b] = [carId, otherCarId].sort();
      const existing = await tx
        .update(schema.carDuplicateCandidates)
        .set({ resolvedAt: new Date(), resolvedBy: actorId })
        .where(
          and(
            isNull(schema.carDuplicateCandidates.resolvedAt),
            sql`least(${schema.carDuplicateCandidates.carId}, ${schema.carDuplicateCandidates.otherCarId}) = ${a}
              and greatest(${schema.carDuplicateCandidates.carId}, ${schema.carDuplicateCandidates.otherCarId}) = ${b}`,
          ),
        )
        .returning({ id: schema.carDuplicateCandidates.id });
      // A computed suggestion has no row yet: store it as resolved, so it isn't suggested again.
      if (!existing.length)
        await tx.insert(schema.carDuplicateCandidates).values({
          carId: a!,
          otherCarId: b!,
          reason: 'dismissed',
          resolvedAt: new Date(),
          resolvedBy: actorId,
        });
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'car.not_duplicate',
        entity: 'car',
        entityId: carId,
        note,
        after: { otherCarId },
      });
    });
  }
}
