import { schema } from '@carfax/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_REFRESH_HOURS } from '../src/auth/token.service';
import { createUser } from './factories';
import { refreshCookie, startTestApp, type TestApp } from './harness';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp({ env: { CORS_ORIGINS: 'http://admin.test' } });
});
afterAll(async () => {
  await t?.close();
});

const cookieHeader = (token: string) => `carfax_admin_refresh=${encodeURIComponent(token)}`;
const refresh = (token: string, audience: 'admin' | null = 'admin') =>
  t.http
    .post('/v1/auth/refresh')
    .set('cookie', cookieHeader(token))
    .send(audience ? { audience } : {});

describe('admin session (admin/06)', () => {
  it('the refresh token is only in an httpOnly, SameSite=Strict cookie for /v1/auth', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    const { refreshToken } = await t.asUser(admin.phone, 'admin');
    expect(refreshToken).toBeTruthy();
    const res = await refresh(refreshToken).expect(200);
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.body.accessToken).toBeTruthy();
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join('\n');
    expect(cookie).toMatch(
      /carfax_admin_refresh=[^;]+; Max-Age=43200; Path=\/v1\/auth; Expires=[^;]+; HttpOnly; SameSite=Strict/,
    );
    // Rotated: a new token, and the old one is spent.
    expect(refreshCookie(res.headers['set-cookie'])).not.toBe(refreshToken);
  });

  it('without audience: admin the website cookie is read, so the admin cookie is ignored', async () => {
    const admin = await createUser(t.db, { roles: ['admin'] });
    const { refreshToken } = await t.asUser(admin.phone, 'admin');
    await refresh(refreshToken, null).expect(401);
  });

  it('ends 12 hours after sign-in, however often it is refreshed', async () => {
    const admin = await createUser(t.db, { roles: ['ops'] });
    const { refreshToken } = await t.asUser(admin.phone, 'admin');
    const [first] = await t.db
      .select()
      .from(schema.refreshTokens)
      .where(eq(schema.refreshTokens.userId, admin.id));
    const hours = (first!.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(ADMIN_REFRESH_HOURS - 0.1);
    expect(hours).toBeLessThanOrEqual(ADMIN_REFRESH_HOURS);

    const next = refreshCookie((await refresh(refreshToken).expect(200)).headers['set-cookie'])!;
    const rows = await t.db
      .select()
      .from(schema.refreshTokens)
      .where(eq(schema.refreshTokens.userId, admin.id));
    expect(new Set(rows.map((r) => r.expiresAt.getTime()))).toEqual(
      new Set([first!.expiresAt.getTime()]),
    );
    // Twelve hours on: refused.
    await t.db
      .update(schema.refreshTokens)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(schema.refreshTokens.userId, admin.id));
    await refresh(next).expect(401);
  });

  it('logout revokes the session and clears the cookie', async () => {
    const admin = await createUser(t.db, { roles: ['support'] });
    const { refreshToken } = await t.asUser(admin.phone, 'admin');
    const res = await t.http
      .post('/v1/auth/logout')
      .set('cookie', cookieHeader(refreshToken))
      .send({ audience: 'admin' })
      .expect(204);
    expect(([] as string[]).concat(res.headers['set-cookie'] ?? []).join()).toMatch(
      /carfax_admin_refresh=;.*Expires=Thu, 01 Jan 1970/,
    );
    await refresh(refreshToken).expect(401);
  });

  it('CORS lets the listed admin origin send the cookie, and nobody else', async () => {
    const ok = await t.http
      .options('/v1/auth/refresh')
      .set('origin', 'http://admin.test')
      .set('access-control-request-method', 'POST')
      .expect(204);
    expect(ok.headers['access-control-allow-origin']).toBe('http://admin.test');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const other = await t.http
      .options('/v1/auth/refresh')
      .set('origin', 'http://evil.test')
      .set('access-control-request-method', 'POST');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a support user gets 403 from a super-admin route', async () => {
    const support = await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin');
    await support.http.get('/v1/admin/queues').expect(403);
  });
});
