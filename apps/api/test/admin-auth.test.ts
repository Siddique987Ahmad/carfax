import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findStaff, seedStaff } from '../src/auth/staff';
import { createUser, nextPhone } from './factories';
import { refreshCookie, startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t?.close();
});

const request = (phone: string) =>
  t.http.post('/v1/auth/otp/request').send({ phone, audience: 'admin' });
const verify = (phone: string, code: string | undefined) =>
  t.http.post('/v1/auth/otp/verify').send({ phone, audience: 'admin', code });
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
const userCount = async () => (await t.db.select().from(schema.users)).length;

describe('admin panel sign-in (admin/04)', () => {
  it('a team member requests and enters a code, then goes on to the second factor', async () => {
    const ops = await createUser(t.db, { roles: ['ops'] });
    expect((await request(ops.phone).expect(200)).body).toEqual({
      sent: true,
      expiresInSeconds: 300,
    });
    // No tokens after the phone code alone: the authenticator step comes next (admin/05).
    const res = await verify(ops.phone, t.lastCode(ops.phone)).expect(200);
    expect(res.body).toEqual({
      secondFactor: { status: 'setup', ticket: expect.any(String), expiresInSeconds: 300 },
    });
    const session = await t.asUser(ops.phone, 'admin');
    expect(session.userId).toBe(ops.id);
  });

  it('a phone that is not staff gets the same answers as a wrong code, and no code is sent', async () => {
    const buyer = await createUser(t.db, { roles: ['buyer'] });
    const stranger = nextPhone();
    const staff = await createUser(t.db, { roles: ['support'] });
    const before = await userCount();

    const asStaff = await request(staff.phone).expect(200);
    for (const phone of [buyer.phone, stranger]) {
      const res = await request(phone).expect(200);
      expect(res.body).toEqual(asStaff.body);
      expect(t.lastCode(phone)).toBeUndefined();
    }

    const staffWrong = await verify(staff.phone, wrong(t.lastCode(staff.phone)!)).expect(400);
    for (const phone of [buyer.phone, stranger]) {
      const res = await verify(phone, '123456').expect(400);
      expect(res.body.error.code).toBe(staffWrong.body.error.code);
      expect(res.body.error.message).toBe(staffWrong.body.error.message);
      expect(res.body.error.details).toEqual(staffWrong.body.error.details);
    }
    // No account is made for a stranger.
    expect(await userCount()).toBe(before);
  });

  it('a disabled team member is treated like a stranger', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    await t.db.update(schema.users).set({ isActive: false }).where(eq(schema.users.id, admin.id));
    await request(admin.phone).expect(200);
    expect(t.lastCode(admin.phone)).toBeUndefined();
  });

  it('the 6th wrong try is blocked, even with the right code', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    await request(admin.phone).expect(200);
    const code = t.lastCode(admin.phone)!;
    for (let left = 4; left >= 0; left--) {
      const res = await verify(admin.phone, wrong(code)).expect(400);
      expect(res.body.error).toMatchObject({
        code: 'OTP_INVALID',
        details: { attemptsLeft: left },
      });
    }
    const sixth = await verify(admin.phone, code).expect(400);
    expect(sixth.body.error.code).toBe('OTP_LOCKED');
  });

  it('a role removed after the code was sent: refused like a wrong code', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    await request(admin.phone).expect(200);
    await t.db.delete(schema.userRoles).where(eq(schema.userRoles.userId, admin.id));
    const res = await verify(admin.phone, t.lastCode(admin.phone)).expect(400);
    expect(res.body.error.code).toBe('OTP_INVALID');
  });

  it('refreshing an admin session stops working once the role is gone', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    const session = await t.asUser(admin.phone, 'admin');
    const ok = await t.http
      .post('/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(200);
    await t.db.delete(schema.userRoles).where(eq(schema.userRoles.userId, admin.id));
    await t.http
      .post('/v1/auth/refresh')
      .send({ refreshToken: refreshCookie(ok.headers['set-cookie']) })
      .expect(403);
  });
});

describe('seed:admin', () => {
  it('makes a phone a team member, and running it again changes nothing', async () => {
    const phone = nextPhone();
    const local = `0${phone.slice(3)}`;
    const first = await seedStaff(t.db, { phone: local, name: 'First Admin' });
    expect(first).toMatchObject({ phone, role: 'admin', created: true });
    expect(await findStaff(t.db, phone)).toEqual({ id: first.userId });
    const again = await seedStaff(t.db, { phone });
    expect(again).toMatchObject({ userId: first.userId, created: false });
    const roles = await t.db
      .select()
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, first.userId));
    expect(roles.map((r) => r.role)).toEqual(['admin']);

    await request(phone).expect(200);
    await verify(phone, t.lastCode(phone)).expect(200);
  });

  it('turns a disabled user back on and refuses a bad phone or role', async () => {
    const user = await createUser(t.db);
    await t.db.update(schema.users).set({ isActive: false }).where(eq(schema.users.id, user.id));
    await seedStaff(t.db, { phone: user.phone, role: 'support' });
    expect(await findStaff(t.db, user.phone)).toEqual({ id: user.id });
    await expect(seedStaff(t.db, { phone: '12345' })).rejects.toThrow(/Not a Pakistani/);
    await expect(seedStaff(t.db, { phone: user.phone, role: 'buyer' as never })).rejects.toThrow(
      /Role must be/,
    );
  });
});
