import { type Db, schema, type Tx, withSystem } from '@carfax/db';
import { ADMIN_ROLES, type AdminRole, normalisePakistanMobile } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

/**
 * Team members (admin/14), for super admins. One team role each (admin, ops or support).
 * Members are deactivated, never deleted, so the audit log still shows who they were. There is
 * always at least one active super admin.
 */
@Injectable()
export class AdminTeamService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list() {
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select u.id, u.name, u.phone, u.is_active, u.last_login_at, u.created_at,
               u.totp_enabled_at is not null as second_factor,
               (select r.role from user_roles r where r.user_id = u.id
                  and r.role in ('admin', 'ops', 'support')
                  order by array_position(array['admin','ops','support']::platform_role[], r.role)
                  limit 1) as role
        from users u
        where exists (select 1 from user_roles r where r.user_id = u.id
                      and r.role in ('admin', 'ops', 'support'))
        order by u.is_active desc, u.name nulls last, u.phone`),
    );
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
      items: rows.map((r) => ({
        id: String(r.id),
        name: (r.name as string | null) ?? null,
        phone: String(r.phone),
        role: r.role as AdminRole,
        isActive: Boolean(r.is_active),
        secondFactor: Boolean(r.second_factor),
        lastLoginAt: iso(r.last_login_at),
        createdAt: iso(r.created_at)!,
      })),
    };
  }

  /** Active super admins other than `except`. */
  private async otherActiveAdmins(tx: Tx, except: string) {
    const [row] = (
      await tx.execute(sql`
        select count(*)::int as n from users u join user_roles r on r.user_id = u.id
        where r.role = 'admin' and u.is_active and u.id <> ${except}`)
    ).rows as { n: number }[];
    return row!.n;
  }

  private async teamRole(tx: Tx, userId: string): Promise<AdminRole | null> {
    const roles = await tx
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(
        and(eq(schema.userRoles.userId, userId), inArray(schema.userRoles.role, [...ADMIN_ROLES])),
      );
    return (ADMIN_ROLES.find((r) => roles.some((x) => x.role === r)) ?? null) as AdminRole | null;
  }

  private async setRole(tx: Tx, actorId: string, userId: string, role: AdminRole) {
    await tx
      .delete(schema.userRoles)
      .where(
        and(eq(schema.userRoles.userId, userId), inArray(schema.userRoles.role, [...ADMIN_ROLES])),
      );
    await tx.insert(schema.userRoles).values({ userId, role, grantedBy: actorId });
  }

  /**
   * Adds a member by phone and role. An existing user (e.g. a buyer) keeps their other roles.
   * They sign in with OTP and set up the second factor on first sign-in (admin/05).
   */
  async add(actorId: string, input: { phone: string; name: string; role: AdminRole }) {
    const phone = normalisePakistanMobile(input.phone);
    if (!phone) throw new AppError('VALIDATION_FAILED', 400, 'Not a Pakistani mobile number');
    return withSystem(this.db, async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.phone, phone))
        .for('update');
      if (existing && (await this.teamRole(tx, existing.id)))
        throw new AppError('CONFLICT', 409, 'This number is already on the team', {
          userId: existing.id,
        });
      let userId = existing?.id;
      if (existing)
        await tx
          .update(schema.users)
          .set({ isActive: true, name: existing.name ?? input.name })
          .where(eq(schema.users.id, existing.id));
      else
        userId = (
          await tx
            .insert(schema.users)
            .values({ phone, name: input.name })
            .returning({ id: schema.users.id })
        )[0]!.id;
      await this.setRole(tx, actorId, userId!, input.role);
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'team.add',
        entity: 'user',
        entityId: userId!,
        after: { phone, name: input.name, role: input.role },
      });
      return { id: userId!, phone, role: input.role };
    });
  }

  /**
   * Change a member's role or deactivate / reactivate them, with a reason. Deactivating ends all
   * their sessions: refresh tokens are revoked, and admin routes re-read the user on every request.
   */
  async update(
    actorId: string,
    id: string,
    change: { role?: AdminRole; isActive?: boolean; reason: string },
  ) {
    return withSystem(this.db, async (tx) => {
      const [user] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, id))
        .for('update');
      const role = user ? await this.teamRole(tx, id) : null;
      if (!user || !role) throw new AppError('NOT_FOUND', 404, 'Not a team member');
      if (id === actorId && change.isActive === false)
        throw new AppError('BAD_REQUEST', 400, 'You can’t deactivate yourself');
      // Serialise the last-super-admin check: lock every super admin's row.
      await tx.execute(sql`
        select u.id from users u join user_roles r on r.user_id = u.id
        where r.role = 'admin' for update of u`);
      const losesAdmin =
        role === 'admin' &&
        user.isActive &&
        ((change.role !== undefined && change.role !== 'admin') || change.isActive === false);
      if (losesAdmin && (await this.otherActiveAdmins(tx, id)) === 0)
        throw new AppError('CONFLICT', 409, 'There must always be at least one active super admin');

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (change.role !== undefined && change.role !== role) {
        await this.setRole(tx, actorId, id, change.role);
        before.role = role;
        after.role = change.role;
      }
      if (change.isActive !== undefined && change.isActive !== user.isActive) {
        await tx
          .update(schema.users)
          .set({ isActive: change.isActive })
          .where(eq(schema.users.id, id));
        before.isActive = user.isActive;
        after.isActive = change.isActive;
        if (!change.isActive)
          await tx
            .update(schema.refreshTokens)
            .set({ revokedAt: new Date() })
            .where(
              and(eq(schema.refreshTokens.userId, id), isNull(schema.refreshTokens.revokedAt)),
            );
      }
      if (Object.keys(after).length === 0)
        throw new AppError('BAD_REQUEST', 400, 'Nothing to change');
      const action =
        after.isActive === false
          ? 'team.deactivate'
          : after.isActive === true
            ? 'team.reactivate'
            : 'team.role';
      await tx.insert(schema.auditLogs).values({
        actorId,
        action,
        entity: 'user',
        entityId: id,
        note: change.reason,
        before,
        after,
      });
      return {
        id,
        role: (after.role as AdminRole | undefined) ?? role,
        isActive: (after.isActive as boolean | undefined) ?? user.isActive,
      };
    });
  }
}
