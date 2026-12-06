import { type Db, garageRiskStats, schema, type Tx, withSystem } from '@carfax/db';
import { type SpotCheckResult, trustScore } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

/**
 * Garage trust and spot-checks (admin/15). The score ranks garages for visits; only a person
 * suspends one. Reasons are worked out live from the same function the nightly worker uses.
 */
@Injectable()
export class AdminGarageTrustService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The riskiest garages first (lowest live score), with reasons in words. */
  async risk(limit = 50) {
    return withSystem(this.db, async (tx) => {
      const stats = await garageRiskStats(tx);
      if (!stats.size) return { items: [] };
      const garages = await tx
        .select({
          id: schema.garages.id,
          name: schema.garages.name,
          city: schema.garages.city,
          status: schema.garages.status,
          savedScore: schema.garages.trustScore,
        })
        .from(schema.garages)
        .where(inArray(schema.garages.id, [...stats.keys()]));
      const lastVisits = await this.lastVisits(tx, [...stats.keys()]);
      const items = garages
        .map((g) => {
          const s = stats.get(g.id)!;
          const { score, reasons } = trustScore(s);
          return { ...g, score, reasons, stats: s, lastSpotCheck: lastVisits.get(g.id) ?? null };
        })
        .sort((a, b) => a.score - b.score || b.stats.jobs - a.stats.jobs)
        .slice(0, limit);
      return { items };
    });
  }

  private async lastVisits(tx: Tx, ids: string[]) {
    const rows = (
      await tx.execute(sql`
        select distinct on (garage_id) garage_id, visited_at, result
        from garage_spot_checks where garage_id in (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})
        order by garage_id, visited_at desc`)
    ).rows as { garage_id: string; visited_at: string; result: SpotCheckResult }[];
    return new Map(
      rows.map((r) => [
        r.garage_id,
        { visitedAt: new Date(r.visited_at).toISOString(), result: r.result },
      ]),
    );
  }

  /** The garage page's trust section: live score and reasons, visits, and report exclusion. */
  async trust(id: string) {
    return withSystem(this.db, async (tx) => {
      const stats = (await garageRiskStats(tx, { garageIds: [id] })).get(id);
      if (!stats) throw new AppError('NOT_FOUND', 404, 'No such garage');
      const visits = await tx
        .select({
          id: schema.garageSpotChecks.id,
          visitedAt: schema.garageSpotChecks.visitedAt,
          result: schema.garageSpotChecks.result,
          notes: schema.garageSpotChecks.notes,
          by: schema.users.name,
        })
        .from(schema.garageSpotChecks)
        .leftJoin(schema.users, eq(schema.users.id, schema.garageSpotChecks.visitedBy))
        .where(eq(schema.garageSpotChecks.garageId, id))
        .orderBy(desc(schema.garageSpotChecks.visitedAt));
      const [excluded] = (
        await tx.execute(sql`
          select count(*) filter (where excluded_from_reports)::int as excluded,
                 count(*) filter (where status = 'approved')::int as approved
          from jobs where garage_id = ${id}`)
      ).rows as { excluded: number; approved: number }[];
      return {
        ...trustScore(stats),
        stats,
        spotChecks: visits.map((v) => ({
          id: v.id,
          visitedAt: v.visitedAt.toISOString(),
          result: v.result,
          notes: v.notes,
          by: v.by,
        })),
        excludedJobs: Number(excluded!.excluded),
        approvedJobs: Number(excluded!.approved),
      };
    });
  }

  /**
   * Log a visit. `removed` also suspends the garage (if it isn't already), and ops say whether its
   * past jobs stay in reports (`excludeJobs`). All in one transaction, audited.
   */
  async addSpotCheck(
    actorId: string,
    id: string,
    input: { visitedAt: string; result: SpotCheckResult; notes?: string; excludeJobs?: boolean },
  ) {
    if (input.result === 'removed' && input.excludeJobs === undefined)
      throw new AppError(
        'VALIDATION_FAILED',
        400,
        'Removing a garage: say whether its past jobs stay in reports',
      );
    if (new Date(input.visitedAt).getTime() > Date.now() + 3_600_000)
      throw new AppError('VALIDATION_FAILED', 400, 'The visit can’t be in the future');
    return withSystem(this.db, async (tx) => {
      const [garage] = await tx
        .select({ status: schema.garages.status, statusReason: schema.garages.statusReason })
        .from(schema.garages)
        .where(eq(schema.garages.id, id))
        .for('update');
      if (!garage) throw new AppError('NOT_FOUND', 404, 'No such garage');
      const [visit] = await tx
        .insert(schema.garageSpotChecks)
        .values({
          garageId: id,
          visitedAt: new Date(input.visitedAt),
          visitedBy: actorId,
          result: input.result,
          notes: input.notes ?? null,
        })
        .returning({ id: schema.garageSpotChecks.id });
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'garage.spot_check',
        entity: 'garage',
        entityId: id,
        note: input.notes ?? null,
        after: { spotCheckId: visit!.id, result: input.result, visitedAt: input.visitedAt },
      });
      if (input.result === 'removed') {
        const reason = `Removed after a spot-check${input.notes ? `: ${input.notes}` : ''}`.slice(
          0,
          500,
        );
        if (garage.status !== 'suspended') {
          await tx
            .update(schema.garages)
            .set({ status: 'suspended', statusReason: reason, statusChangedAt: new Date() })
            .where(eq(schema.garages.id, id));
          await tx.insert(schema.auditLogs).values({
            actorId,
            action: 'garage.suspend',
            entity: 'garage',
            entityId: id,
            note: reason,
            before: { status: garage.status, statusReason: garage.statusReason },
            after: { status: 'suspended', statusReason: reason },
          });
        }
        if (input.excludeJobs) await this.exclude(tx, actorId, id, true, reason);
      }
      return { id: visit!.id };
    });
  }

  /** Keep this garage's jobs out of reports, or put them back. Audited. */
  async setExclusion(actorId: string, id: string, exclude: boolean, reason: string) {
    return withSystem(this.db, async (tx) => {
      const [garage] = await tx
        .select({ id: schema.garages.id })
        .from(schema.garages)
        .where(eq(schema.garages.id, id))
        .for('update');
      if (!garage) throw new AppError('NOT_FOUND', 404, 'No such garage');
      return { jobs: await this.exclude(tx, actorId, id, exclude, reason) };
    });
  }

  /**
   * Excluding marks every job of the garage. Putting them back un-marks only the jobs the last
   * garage-wide exclusion marked (kept in its audit entry), not jobs excluded one by one.
   */
  private async exclude(tx: Tx, actorId: string, id: string, exclude: boolean, reason: string) {
    let jobIds: string[];
    if (exclude) {
      jobIds = (
        await tx
          .update(schema.jobs)
          .set({ excludedFromReports: true })
          .where(and(eq(schema.jobs.garageId, id), eq(schema.jobs.excludedFromReports, false)))
          .returning({ id: schema.jobs.id })
      ).map((j) => j.id);
    } else {
      const [last] = await tx
        .select({ after: schema.auditLogs.after })
        .from(schema.auditLogs)
        .where(
          and(
            eq(schema.auditLogs.entity, 'garage'),
            eq(schema.auditLogs.entityId, id),
            eq(schema.auditLogs.action, 'garage.exclude_jobs'),
          ),
        )
        .orderBy(desc(schema.auditLogs.id))
        .limit(1);
      const ids = ((last?.after as { jobIds?: string[] } | null)?.jobIds ?? []) as string[];
      jobIds = ids.length
        ? (
            await tx
              .update(schema.jobs)
              .set({ excludedFromReports: false })
              .where(and(eq(schema.jobs.garageId, id), inArray(schema.jobs.id, ids)))
              .returning({ id: schema.jobs.id })
          ).map((j) => j.id)
        : [];
    }
    await tx.insert(schema.auditLogs).values({
      actorId,
      action: exclude ? 'garage.exclude_jobs' : 'garage.include_jobs',
      entity: 'garage',
      entityId: id,
      note: reason,
      after: { jobIds },
    });
    return jobIds.length;
  }
}
