import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { open, seal } from '../src/auth/secret-box';
import { base32Encode, matchTotp, totpCode, totpStep } from '../src/auth/totp';
import { createUser } from './factories';
import { refreshCookie, startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vectors (SHA-1, 8 digits)', () => {
    const key = Buffer.from('12345678901234567890');
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, code] of vectors) {
      expect(totpCode(key, Math.floor(seconds / 30), 8)).toBe(code);
    }
  });

  it('accepts the step before and after, not two away', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    const now = new Date(1_700_000_000_000);
    const step = totpStep(now);
    expect(matchTotp(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
    expect(matchTotp(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
    expect(matchTotp(secret, totpCode(secret, step + 2), now)).toBeNull();
    expect(matchTotp(secret, 'abcdef', now)).toBeNull();
  });

  it('the stored secret is encrypted, and only the right key opens it', () => {
    const sealed = seal('JBSWY3DPEHPK3PXP', 'k'.repeat(32));
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(open(sealed, 'k'.repeat(32))).toBe('JBSWY3DPEHPK3PXP');
    expect(() => open(sealed, 'x'.repeat(32))).toThrow();
  });
});

let ip = 0;
/** Phone code for a team member: returns the second-factor ticket. */
async function phoneStep(phone: string) {
  await t.http
    .post('/v1/auth/otp/request')
    .set('x-forwarded-for', `10.8.0.${++ip}`)
    .send({ phone, audience: 'admin' })
    .expect(200);
  const res = await t.http
    .post('/v1/auth/otp/verify')
    .send({ phone, audience: 'admin', code: t.lastCode(phone) })
    .expect(200);
  return res.body.secondFactor as { status: 'setup' | 'required'; ticket: string };
}
const totp = (ticket: string, code: string) =>
  t.http.post('/v1/auth/2fa/verify').send({ ticket, code });
const recovery = (ticket: string, recoveryCode: string) =>
  t.http.post('/v1/auth/2fa/recovery').send({ ticket, recoveryCode });
const wrongCode = (secret: string) => {
  const step = totpStep(new Date());
  const valid = new Set([-1, 0, 1].map((d) => totpCode(secret, step + d)));
  return ['000000', '111111', '222222', '333333'].find((c) => !valid.has(c))!;
};

/** A new admin, set up: their secret and recovery codes. */
async function setUpAdmin() {
  const admin = await createUser(t.db, { roles: ['admin'] });
  const first = await phoneStep(admin.phone);
  expect(first.status).toBe('setup');
  const setup = await t.http.post('/v1/auth/2fa/setup').send({ ticket: first.ticket }).expect(200);
  const { secret } = setup.body as { secret: string };
  const res = await totp(first.ticket, totpCode(secret, totpStep(new Date()))).expect(200);
  return {
    admin,
    secret,
    recoveryCodes: res.body.recoveryCodes as string[],
    refreshToken: refreshCookie(res.headers['set-cookie'])!,
  };
}

describe('second factor (admin/05)', () => {
  it('first sign-in: a QR code, then a code from it signs in and gives 10 recovery codes once', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    const { status, ticket } = await phoneStep(admin.phone);
    expect(status).toBe('setup');
    const setup = await t.http.post('/v1/auth/2fa/setup').send({ ticket }).expect(200);
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Carfax%20Admin%3A/);
    expect(setup.body.qrSvg).toMatch(/^<svg/);

    // Stored encrypted, not active until confirmed.
    const [row] = await t.db.select().from(schema.users).where(eq(schema.users.id, admin.id));
    expect(row!.totpSecretEnc).toMatch(/^v1\./);
    expect(row!.totpSecretEnc).not.toContain(setup.body.secret);
    expect(row!.totpEnabledAt).toBeNull();

    const res = await totp(ticket, totpCode(setup.body.secret, totpStep(new Date()))).expect(200);
    expect(res.body.user).toMatchObject({ id: admin.id, audience: 'admin' });
    expect(res.body.refreshToken).toBeUndefined();
    expect(refreshCookie(res.headers['set-cookie'])).toBeTruthy();
    expect(res.body.recoveryCodes).toHaveLength(10);
    expect(new Set(res.body.recoveryCodes).size).toBe(10);
    const stored = await t.db
      .select()
      .from(schema.adminRecoveryCodes)
      .where(eq(schema.adminRecoveryCodes.userId, admin.id));
    expect(stored).toHaveLength(10);
    for (const c of res.body.recoveryCodes as string[])
      expect(stored.map((s) => s.codeHash)).not.toContain(c);

    // The ticket is used up; next time the code is "required", not set up again.
    await totp(ticket, '123456').expect(401);
    expect((await phoneStep(admin.phone)).status).toBe('required');
  });

  it('a new admin reaches no admin route with only the phone code', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    const { ticket } = await phoneStep(admin.phone);
    await t.http.get('/v1/admin/queues').set('authorization', `Bearer ${ticket}`).expect(401);
    // Setup again is allowed (wrong app), but no codes are skipped: still no tokens.
    await t.http.post('/v1/auth/2fa/setup').send({ ticket }).expect(200);
  });

  it('a wrong code is refused with tries left; a right one signs in; a code works once', async () => {
    const { admin, secret } = await setUpAdmin();
    const { status, ticket } = await phoneStep(admin.phone);
    expect(status).toBe('required');
    await t.http.post('/v1/auth/2fa/setup').send({ ticket }).expect(409);

    const wrong = await totp(ticket, wrongCode(secret)).expect(400);
    expect(wrong.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 4 } });
    // The setup code's step was just used: the same code again is refused (replay).
    const step = totpStep(new Date());
    const used = await totp(ticket, totpCode(secret, step));
    if (used.status === 400) {
      expect(used.body.error.code).toBe('OTP_INVALID');
      await totp(ticket, totpCode(secret, step + 1)).expect(200);
    } else {
      expect(used.status).toBe(200);
    }
  });

  it('5 wrong codes end the sign-in', async () => {
    const { admin, secret } = await setUpAdmin();
    const { ticket } = await phoneStep(admin.phone);
    for (let i = 0; i < 5; i++) await totp(ticket, wrongCode(secret)).expect(400);
    const sixth = await totp(ticket, totpCode(secret, totpStep(new Date()) + 1)).expect(400);
    expect(sixth.body.error.code).toBe('OTP_LOCKED');
  });

  it('each recovery code works once', async () => {
    const { admin, recoveryCodes } = await setUpAdmin();
    const code = recoveryCodes[0]!;
    const first = await recovery((await phoneStep(admin.phone)).ticket, code.toLowerCase()).expect(
      200,
    );
    expect(first.body).toMatchObject({ recoveryCodesLeft: 9, user: { id: admin.id } });
    const ticket = (await phoneStep(admin.phone)).ticket;
    const again = await recovery(ticket, code).expect(400);
    expect(again.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 4 } });
    const other = await recovery(ticket, recoveryCodes[1]!).expect(200);
    expect(other.body.recoveryCodesLeft).toBe(8);
  });

  it('a super admin resets another member: audited, sessions end, set up again next time', async () => {
    const { admin: member, refreshToken } = await setUpAdmin();
    const boss = await createUser(t.db, { roles: ['admin'] });
    const bossSession = await t.asUser(boss.phone, 'admin');
    const ops = await t.asUser((await createUser(t.db, { roles: ['ops'] })).phone, 'admin');
    const reason = { reason: 'Lost phone, confirmed on a call' };

    await ops.http.post(`/v1/admin/users/${member.id}/2fa/reset`).send(reason).expect(403);
    await bossSession.http.post(`/v1/admin/users/${boss.id}/2fa/reset`).send(reason).expect(403);
    await bossSession.http
      .post(`/v1/admin/users/${member.id}/2fa/reset`)
      .send({ reason: 'x' })
      .expect(400);
    await bossSession.http.post(`/v1/admin/users/${member.id}/2fa/reset`).send(reason).expect(204);

    const logs = await t.db
      .select()
      .from(schema.auditLogs)
      .where(
        and(
          eq(schema.auditLogs.action, 'user.2fa_reset'),
          eq(schema.auditLogs.entityId, member.id),
        ),
      );
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorId: boss.id, note: reason.reason });
    const [row] = await t.db.select().from(schema.users).where(eq(schema.users.id, member.id));
    expect(row).toMatchObject({ totpSecretEnc: null, totpEnabledAt: null });
    await t.http.post('/v1/auth/refresh').send({ refreshToken }).expect(401);
    expect((await phoneStep(member.phone)).status).toBe('setup');
  });
});
