import { type Db, schema, withSystem } from '@carfax/db';
import type { DisputeStatus } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The changes that count as fixing a dispute: the admin/12 corrections and rejecting the job. */
export const FIX_ACTIONS = ['job.correct', 'job.reject', 'car.edit'] as const;

/**
 * Car owners' disputes (admin/19). Open ones are a queue, oldest first; while open, the job is
 * "under review" in reports (workers/06). The team fixes the record with the correction tools
 * (admin/12), then resolves the dispute as fixed, which links those changes, or rejects it with a
 * reason. Either way the owner is told by WhatsApp or SMS.
 */
@Injectable()
export class AdminDisputesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly queue: QueueService,
  ) {}

  async list(q: { status: DisputeStatus; page: number; pageSize: number }) {
    return withSystem(this.db, async (tx) => {
      const [{ total }] = (
        await tx.execute(
          sql`select count(*)::int as total from disputes where status = ${q.status}`,
        )
      ).rows as [{ total: number }];
      // Open: oldest first, like flagged jobs. Resolved: most recent first.
      const order = q.status === 'open' ? sql`d.created_at, d.id` : sql`d.resolved_at desc, d.id`;
      const { rows } = await tx.execute(sql`
        select d.id, d.car_id, d.job_id, d.message, d.status, d.created_at, d.resolved_at,
               c.make, c.model, c.year, j.service_date::text as service_date, g.name as garage_name,
               (select reg_no from car_registrations r where r.car_id = d.car_id
                 order by r.valid_to desc nulls first limit 1) as reg_no
        from disputes d join cars c on c.id = d.car_id
        left join jobs j on j.id = d.job_id left join garages g on g.id = j.garage_id
        where d.status = ${q.status}
        order by ${order}
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      return {
        total,
        page: q.page,
        pageSize: q.pageSize,
        items: rows.map((r) => ({
          id: String(r.id),
          status: r.status as DisputeStatus,
          message: String(r.message),
          createdAt: iso(r.created_at)!,
          resolvedAt: iso(r.resolved_at),
          car: {
            id: String(r.car_id),
            name: [r.make, r.model].filter(Boolean).join(' ') || null,
            regNo: str(r.reg_no),
          },
          job: r.job_id
            ? {
                id: String(r.job_id),
                serviceDate: String(r.service_date),
                garage: String(r.garage_name),
              }
            : null,
        })),
      };
    });
  }

  /**
   * One dispute, with the owner (name and phone, for a call if needed), the job, and the
   * corrections made to the job or car since it was filed: the ones "fixed" will link.
   */
  async detail(id: string) {
    return withSystem(this.db, async (tx) => {
      const [d] = (
        await tx.execute(sql`
          select d.*, u.name as owner_name, u.phone as owner_phone, r.name as resolver_name
          from disputes d join users u on u.id = d.user_id left join users r on r.id = d.resolved_by
          where d.id = ${id}`)
      ).rows as Record<string, unknown>[];
      if (!d) throw new AppError('NOT_FOUND', 404, 'No such dispute');
      const corrections = await this.corrections(tx, d);
      const messages = (
        await tx.execute(sql`
          select status, channel, created_at, error_code from messages
          where dispute_id = ${id} order by created_at`)
      ).rows as Record<string, unknown>[];
      return {
        id,
        status: d.status as DisputeStatus,
        message: String(d.message),
        carId: String(d.car_id),
        jobId: str(d.job_id),
        createdAt: iso(d.created_at)!,
        owner: { name: str(d.owner_name), phone: String(d.owner_phone) },
        resolution: d.resolved_at
          ? { note: String(d.resolution_note), at: iso(d.resolved_at)!, by: str(d.resolver_name) }
          : null,
        corrections,
        messages: messages.map((m) => ({
          status: String(m.status),
          channel: str(m.channel),
          at: iso(m.created_at)!,
          errorCode: str(m.error_code),
        })),
      };
    });
  }

  private async corrections(
    tx: Parameters<Parameters<typeof withSystem>[1]>[0],
    d: Record<string, unknown>,
  ) {
    const { rows } = await tx.execute(sql`
      select a.id, a.action, a.note, a.created_at, u.name as by_name
      from audit_logs a left join users u on u.id = a.actor_id
      where a.created_at >= ${d.created_at as string}
        and ((a.entity = 'job' and a.entity_id = ${d.job_id as string | null}
              and a.action in ('job.correct', 'job.reject'))
          or (a.entity = 'car' and a.entity_id = ${d.car_id as string} and a.action = 'car.edit'))
      order by a.created_at, a.id`);
    return rows.map((a) => ({
      auditId: Number(a.id),
      action: String(a.action) as (typeof FIX_ACTIONS)[number],
      note: str(a.note),
      at: iso(a.created_at)!,
      by: str(a.by_name),
    }));
  }

  /**
   * Resolves an open dispute with a note the owner is sent. `fixed` needs a correction made to the
   * job or car since the dispute was filed (409 otherwise) and links it in the audit log.
   */
  async resolve(
    actorId: string,
    id: string,
    input: { outcome: 'fixed' | 'rejected'; note: string },
  ) {
    const result = await withSystem(this.db, async (tx) => {
      const [d] = (await tx.execute(sql`select * from disputes where id = ${id} for update`))
        .rows as Record<string, unknown>[];
      if (!d) throw new AppError('NOT_FOUND', 404, 'No such dispute');
      if (d.status !== 'open') throw new AppError('CONFLICT', 409, `Already ${String(d.status)}`);
      const corrections = await this.corrections(tx, d);
      if (input.outcome === 'fixed' && corrections.length === 0)
        throw new AppError(
          'CONFLICT',
          409,
          'Correct the job or car first (Edit), then mark the dispute fixed',
        );
      await tx
        .update(schema.disputes)
        .set({
          status: input.outcome,
          resolutionNote: input.note,
          resolvedBy: actorId,
          resolvedAt: new Date(),
        })
        .where(and(eq(schema.disputes.id, id), eq(schema.disputes.status, 'open')));
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: `dispute.${input.outcome === 'fixed' ? 'fix' : 'reject'}`,
        entity: 'dispute',
        entityId: id,
        note: input.note,
        before: { status: 'open' },
        after: {
          status: input.outcome,
          ...(input.outcome === 'fixed'
            ? { correctionAuditIds: corrections.map((c) => c.auditId) }
            : {}),
        },
      });
      const [message] = await tx
        .insert(schema.messages)
        .values({ kind: 'dispute_result', disputeId: id, userId: String(d.user_id) })
        .returning({ id: schema.messages.id });
      return { messageId: message!.id };
    });
    await this.queue.enqueueMessage(result.messageId);
    return { id, status: input.outcome };
  }
}
