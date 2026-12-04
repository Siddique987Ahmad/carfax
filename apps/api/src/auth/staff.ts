import { type Db, schema, withSystem } from '@carfax/db';
import { ADMIN_ROLES, type AdminRole, normalisePakistanMobile } from '@carfax/shared';
import { and, eq, inArray } from 'drizzle-orm';

/**
 * The user behind a phone if they may use the admin panel (admin/04): active, with a team role
 * (admin, ops or support). Anyone else gets `null`.
 */
export async function findStaff(db: Db, phone: string): Promise<{ id: string } | null> {
  const [row] = await withSystem(db, (tx) =>
    tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .innerJoin(schema.userRoles, eq(schema.userRoles.userId, schema.users.id))
      .where(
        and(
          eq(schema.users.phone, phone),
          eq(schema.users.isActive, true),
          inArray(schema.userRoles.role, [...ADMIN_ROLES]),
        ),
      )
      .limit(1),
  );
  return row ?? null;
}

/**
 * Makes a phone a team member (admin/04: `pnpm --filter @carfax/api seed:admin --phone=…`): creates
 * the user if needed, turns them active, and gives the role. Safe to run again.
 */
export async function seedStaff(
  db: Db,
  input: { phone: string; name?: string; role?: AdminRole },
): Promise<{ userId: string; phone: string; role: AdminRole; created: boolean }> {
  const phone = normalisePakistanMobile(input.phone);
  if (!phone) throw new Error(`Not a Pakistani mobile number: ${input.phone}`);
  const role = input.role ?? 'admin';
  if (!ADMIN_ROLES.includes(role)) throw new Error(`Role must be one of ${ADMIN_ROLES.join(', ')}`);
  return withSystem(db, async (tx) => {
    const [existing] = await tx.select().from(schema.users).where(eq(schema.users.phone, phone));
    let userId = existing?.id;
    if (existing) {
      await tx
        .update(schema.users)
        .set({ isActive: true, ...(input.name ? { name: input.name } : {}) })
        .where(eq(schema.users.id, existing.id));
    } else {
      const [created] = await tx
        .insert(schema.users)
        .values({ phone, name: input.name ?? null })
        .returning({ id: schema.users.id });
      userId = created!.id;
    }
    await tx.insert(schema.userRoles).values({ userId: userId!, role }).onConflictDoNothing();
    await tx.insert(schema.auditLogs).values({
      action: 'staff.seed',
      entity: 'user',
      entityId: userId!,
      note: `Given the ${role} role by the seed:admin command`,
    });
    return { userId: userId!, phone, role, created: !existing };
  });
}
