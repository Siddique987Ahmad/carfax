import { buildReportSnapshot, type Db, reportCarIds, schema, withSystem } from '@carfax/db';
import { normaliseChassisNo, normaliseRegNo, type ReportSnapshot } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ne, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

type Tx = Parameters<Parameters<typeof withSystem>[1]>[0];

/** Pakistan date (UTC+5) of a moment, 'YYYY-MM-DD'. */
const pkDate = (at: Date) => new Date(at.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);

const NOT_VERIFIED = () =>
  new AppError('FORBIDDEN', 403, "We couldn't confirm this car is yours", {
    reason: 'not_verified',
  });

export interface OwnerCar {
  carId: string;
  make: string | null;
  model: string | null;
  year: number | null;
  regNo: string | null;
  method: 'phone' | 'chassis';
  claimedAt: string;
  /** Set when someone else claimed the car later: you see records up to this day. */
  recordsUntil: string | null;
}

/**
 * Car owners (api/20). A plate alone proves nothing (anyone can read one), so a claim needs the
 * owner's verified phone to be the customer phone on one of the car's jobs (checked here, never
 * shown), or the full chassis number from the registration book. A claimed car's record is the
 * report, built live and free, for that owner only. Unknown cars and failed checks get the same
 * answer, so claims can't be used to find out what we know.
 */
@Injectable()
export class OwnerService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async claim(userId: string, input: { plate?: string; chassisNo?: string }) {
    const plate = input.plate ? normaliseRegNo(input.plate) : null;
    const chassis = input.chassisNo ? normaliseChassisNo(input.chassisNo) : null;
    if (!plate && !chassis)
      throw new AppError('VALIDATION_FAILED', 400, 'Give the plate or the chassis number');
    return withSystem(this.db, async (tx) => {
      const found = plate ? await this.byPlate(tx, plate) : await this.byChassis(tx, chassis!);
      if (!found) throw NOT_VERIFIED();
      const ids = await reportCarIds(tx, found);
      if (!ids.length) throw NOT_VERIFIED();
      const carId = ids[0]!;

      let method: 'phone' | 'chassis' | null = null;
      if (await this.phoneOnAJob(tx, userId, ids)) method = 'phone';
      else if (chassis) {
        const { rows } = await tx.execute(
          sql`select 1 from cars where id in ${ids} and chassis_no = ${chassis} limit 1`,
        );
        if (rows.length) method = 'chassis';
      }
      if (!method) throw NOT_VERIFIED();

      const [claim] = await tx
        .insert(schema.carClaims)
        .values({ carId, userId, method })
        .onConflictDoNothing()
        .returning();
      return { carId, method: claim?.method ?? method, alreadyClaimed: !claim };
    });
  }

  async cars(userId: string): Promise<OwnerCar[]> {
    return withSystem(this.db, async (tx) => {
      const claims = await tx
        .select()
        .from(schema.carClaims)
        .where(eq(schema.carClaims.userId, userId))
        .orderBy(desc(schema.carClaims.claimedAt));
      const out: OwnerCar[] = [];
      for (const c of claims) {
        const { rows } = await tx.execute(sql`
          select c.make, c.model, c.year,
            (select reg_no from car_registrations r where r.car_id = c.id and r.valid_to is null
              order by r.valid_from desc limit 1) as "regNo"
          from cars c where c.id = ${c.carId}`);
        const car = rows[0] as Pick<OwnerCar, 'make' | 'model' | 'year' | 'regNo'>;
        out.push({
          carId: c.carId,
          ...car,
          method: c.method,
          claimedAt: c.claimedAt.toISOString(),
          recordsUntil: await this.until(tx, c),
        });
      }
      return out;
    });
  }

  /** The record of a car you claimed: the report shape (api/17), up to a later owner's claim. */
  async record(
    userId: string,
    carId: string,
  ): Promise<{ recordsUntil: string | null; report: ReportSnapshot }> {
    return withSystem(this.db, async (tx) => {
      const claim = await this.ownClaim(tx, userId, carId);
      const recordsUntil = await this.until(tx, claim);
      const report = await buildReportSnapshot(tx, claim.carId, new Date(), {
        until: recordsUntil ?? undefined,
      });
      if (!report) throw new AppError('NOT_FOUND', 404, 'No such car');
      return { recordsUntil, report };
    });
  }

  /** Files a dispute on a car you claimed; ops reviews it (admin/19). */
  async dispute(userId: string, input: { carId: string; jobId?: string; message: string }) {
    return withSystem(this.db, async (tx) => {
      const claim = await this.ownClaim(tx, userId, input.carId);
      if (input.jobId) {
        // Only a job the owner can see: reportable, on this car (or one merged into it), in range.
        const report = await buildReportSnapshot(tx, claim.carId, new Date(), {
          until: (await this.until(tx, claim)) ?? undefined,
        });
        if (!report?.services.some((s) => s.jobId === input.jobId))
          throw new AppError('NOT_FOUND', 404, 'No such record on this car');
        const [open] = await tx
          .select({ id: schema.disputes.id })
          .from(schema.disputes)
          .where(
            and(
              eq(schema.disputes.jobId, input.jobId),
              eq(schema.disputes.userId, userId),
              eq(schema.disputes.status, 'open'),
            ),
          );
        if (open)
          throw new AppError('CONFLICT', 409, 'You already reported this record', {
            disputeId: open.id,
          });
      }
      const [created] = await tx
        .insert(schema.disputes)
        .values({
          carId: claim.carId,
          jobId: input.jobId ?? null,
          userId,
          message: input.message,
        })
        .returning();
      return this.view(created!);
    });
  }

  async disputes(userId: string) {
    const rows = await withSystem(this.db, (tx) =>
      tx
        .select()
        .from(schema.disputes)
        .where(eq(schema.disputes.userId, userId))
        .orderBy(desc(schema.disputes.createdAt))
        .limit(100),
    );
    return { disputes: rows.map((d) => this.view(d)) };
  }

  private view(d: typeof schema.disputes.$inferSelect) {
    return {
      id: d.id,
      carId: d.carId,
      jobId: d.jobId,
      message: d.message,
      status: d.status,
      resolutionNote: d.resolutionNote,
      createdAt: d.createdAt.toISOString(),
      resolvedAt: d.resolvedAt?.toISOString() ?? null,
    };
  }

  private async ownClaim(tx: Tx, userId: string, carId: string) {
    // Claims are on the car a merge kept; an id of a car merged away finds it too.
    const ids = await reportCarIds(tx, carId);
    const root = ids[0];
    const [claim] = root
      ? await tx
          .select()
          .from(schema.carClaims)
          .where(and(eq(schema.carClaims.userId, userId), eq(schema.carClaims.carId, root)))
      : [];
    if (!claim) throw new AppError('NOT_FOUND', 404, 'You have not claimed this car');
    return claim;
  }

  /** The day someone else claimed the car after this claim, if anyone did. */
  private async until(tx: Tx, claim: typeof schema.carClaims.$inferSelect) {
    const c = schema.carClaims;
    const [next] = await tx
      .select({ claimedAt: c.claimedAt })
      .from(c)
      .where(
        and(eq(c.carId, claim.carId), ne(c.userId, claim.userId), gt(c.claimedAt, claim.claimedAt)),
      )
      .orderBy(asc(c.claimedAt))
      .limit(1);
    return next ? pkDate(next.claimedAt) : null;
  }

  private async phoneOnAJob(tx: Tx, userId: string, carIds: string[]) {
    const { rows } = await tx.execute(sql`
      select 1 from jobs j
        join customers cu on cu.id = j.customer_id and cu.garage_id = j.garage_id
        join users u on u.id = ${userId}
      where j.car_id in ${carIds} and cu.phone = u.phone and j.status <> 'rejected'
      limit 1`);
    return rows.length > 0;
  }

  private async byPlate(tx: Tx, plate: string) {
    const { rows } = await tx.execute(sql`
      select car_id from car_registrations where reg_no = ${plate} and valid_to is null limit 1`);
    return rows[0] ? String((rows[0] as { car_id: string }).car_id) : null;
  }

  private async byChassis(tx: Tx, chassis: string) {
    const { rows } = await tx.execute(
      sql`select id from cars where chassis_no = ${chassis} limit 1`,
    );
    return rows[0] ? String((rows[0] as { id: string }).id) : null;
  }
}
