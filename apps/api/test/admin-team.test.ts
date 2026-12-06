import { schema } from '@carfax/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let boss: Http;
let bossId: string;
beforeAll(async () => {
  t = await startTestApp();
  const b = await createUser(t.db, { roles: ['admin'], name: 'Boss' });
  bossId = b.id;
  boss = (await t.asUser(b.phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

const refresh = (token: string) =>
  t.http
    .post('/v1/auth/refresh')
    .set('cookie', `carfax_admin_refresh=${token}`)
    .send({ audience: 'admin' });

describe('the team (admin/14)', () => {
  it('a new ops member can be added and sign in; deactivating signs them out for good', async () => {
    const phone = '+923215550101';
    const { body } = await boss
      .post('/v1/admin/team')
      .send({ phone: '0321-5550101', name: 'New Ops', role: 'ops' })
      .expect(201);
    expect(body).toMatchObject({ phone, role: 'ops' });
    await boss.post('/v1/admin/team').send({ phone, name: 'Again', role: 'ops' }).expect(409);

    // Signs in with OTP and sets up the authenticator (the harness does both).
    const ops = await t.asUser(phone, 'admin');
    await ops.http.get('/v1/admin/jobs/flagged').expect(200);
    await ops.http.get('/v1/admin/team').expect(403); // super admins only
    const listed = (await boss.get('/v1/admin/team').expect(200)).body.items.find(
      (m: { id: string }) => m.id === body.id,
    );
    expect(listed).toMatchObject({ role: 'ops', isActive: true, secondFactor: true });
    expect(listed.lastLoginAt).not.toBeNull();

    await boss
      .patch(`/v1/admin/team/${body.id}`)
      .send({ isActive: false, reason: 'Left the company' })
      .expect(200);
    // The access token still in their browser stops working at once (admin routes re-check),
    // the refresh token is revoked, and a new sign-in gets no code.
    await ops.http.get('/v1/admin/jobs/flagged').expect(403);
    expect((await refresh(ops.refreshToken)).status).toBe(401);
    const before = t.lastCode(phone);
    await t.http.post('/v1/auth/otp/request').send({ phone, audience: 'admin' }).expect(200);
    expect(t.lastCode(phone)).toBe(before);
    expect(
      (await t.http.post('/v1/auth/otp/verify').send({ phone, audience: 'admin', code: before }))
        .status,
    ).not.toBe(200);

    const [audit] = await t.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, 'team.deactivate'));
    expect(audit).toMatchObject({ actorId: bossId, entityId: body.id, note: 'Left the company' });
  });

  it('changes a role; an existing user keeps their other roles', async () => {
    const buyer = await createUser(t.db, { roles: ['buyer'], name: 'Buyer' });
    const { body } = await boss
      .post('/v1/admin/team')
      .send({ phone: buyer.phone, name: 'Ignored', role: 'support' })
      .expect(201);
    expect(body.id).toBe(buyer.id);
    await boss
      .patch(`/v1/admin/team/${buyer.id}`)
      .send({ role: 'ops', reason: 'Moved to the ops desk' })
      .expect(200);
    const roles = await t.db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, buyer.id));
    expect(roles.map((r) => r.role).sort()).toEqual(['buyer', 'ops']);
    const [user] = await t.db.select().from(schema.users).where(eq(schema.users.id, buyer.id));
    expect(user!.name).toBe('Buyer');
  });

  it('the last active super admin can’t be downgraded or deactivated', async () => {
    // Other tests' super admins: deactivate them all directly, leaving Boss alone.
    await t.db.execute(
      sql`update users set is_active = false where id <> ${bossId}
          and id in (select user_id from user_roles where role = 'admin')`,
    );
    await boss
      .patch(`/v1/admin/team/${bossId}`)
      .send({ role: 'ops', reason: 'Step down please' })
      .expect(409);
    await boss
      .patch(`/v1/admin/team/${bossId}`)
      .send({ isActive: false, reason: 'Leaving now' })
      .expect(400); // and not yourself
    const second = await createUser(t.db, { roles: ['admin'], name: 'Second' });
    await boss
      .patch(`/v1/admin/team/${second.id}`)
      .send({ isActive: false, reason: 'Deactivate the other' })
      .expect(200);
    // With a second active super admin, Boss may step down.
    await boss
      .patch(`/v1/admin/team/${second.id}`)
      .send({ isActive: true, reason: 'Back again' })
      .expect(200);
    await boss
      .patch(`/v1/admin/team/${bossId}`)
      .send({ role: 'ops', reason: 'Step down now' })
      .expect(200);
  });
});
