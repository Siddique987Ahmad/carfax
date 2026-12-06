import { type Db, withSystem } from '@carfax/db';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB } from '../db/db.module';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export interface AuditQuery {
  actor?: string;
  entity?: string;
  entityId?: string;
  action?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

/**
 * The audit log viewer (admin/20), super admins only. Read-only: the API's database user can't
 * change or delete audit rows (db/06), and there is no endpoint that would.
 */
@Injectable()
export class AdminAuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Newest first. `action` matches exactly, or a whole area when it ends in '.' ('car.'). */
  async list(q: AuditQuery) {
    const where = [sql`true`];
    if (q.actor === 'system') where.push(sql`a.actor_id is null`);
    else if (q.actor) where.push(sql`a.actor_id = ${q.actor}::uuid`);
    if (q.entity) where.push(sql`a.entity = ${q.entity}`);
    if (q.entityId) where.push(sql`a.entity_id = ${q.entityId}::uuid`);
    if (q.action)
      where.push(
        q.action.endsWith('.')
          ? sql`a.action like ${q.action.replace(/[%_\\]/g, '') + '%'}`
          : sql`a.action = ${q.action}`,
      );
    // Pakistan days.
    if (q.from)
      where.push(sql`a.created_at >= (${q.from}::date)::timestamp at time zone 'Asia/Karachi'`);
    if (q.to)
      where.push(sql`a.created_at < (${q.to}::date + 1)::timestamp at time zone 'Asia/Karachi'`);
    const cond = sql.join(where, sql` and `);
    return withSystem(this.db, async (tx) => {
      const [{ total }] = (
        await tx.execute(sql`select count(*)::int as total from audit_logs a where ${cond}`)
      ).rows as [{ total: number }];
      const { rows } = await tx.execute(sql`
        select a.id, a.action, a.entity, a.entity_id, a.note, a.before, a.after, a.created_at,
               a.actor_id, u.name as actor_name, u.phone as actor_phone
        from audit_logs a left join users u on u.id = a.actor_id
        where ${cond}
        order by a.created_at desc, a.id desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      return {
        total,
        page: q.page,
        pageSize: q.pageSize,
        items: rows.map((r) => ({
          id: Number(r.id),
          action: String(r.action),
          entity: String(r.entity),
          entityId: str(r.entity_id),
          note: str(r.note),
          before: (r.before as Record<string, unknown> | null) ?? null,
          after: (r.after as Record<string, unknown> | null) ?? null,
          at: iso(r.created_at)!,
          actor: r.actor_id
            ? { id: String(r.actor_id), name: str(r.actor_name), phone: str(r.actor_phone) }
            : null,
        })),
      };
    });
  }

  /** What the filters can pick from: every action and kind of record in the log, and who acted. */
  async filters() {
    return withSystem(this.db, async (tx) => {
      const actions = (
        await tx.execute(sql`select distinct action from audit_logs order by action`)
      ).rows.map((r) => String(r.action));
      const entities = (
        await tx.execute(sql`select distinct entity from audit_logs order by entity`)
      ).rows.map((r) => String(r.entity));
      const actors = (
        await tx.execute(sql`
          select u.id, u.name, u.phone from users u
          where exists (select 1 from audit_logs a where a.actor_id = u.id)
          order by u.name nulls last, u.phone`)
      ).rows.map((r) => ({ id: String(r.id), name: str(r.name), phone: String(r.phone) }));
      return { actions, entities, actors };
    });
  }
}
