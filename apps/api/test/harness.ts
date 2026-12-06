import { randomUUID } from 'node:crypto';
import { createTestDatabase } from '@carfax/db/testing';
import type { INestApplication, Type } from '@nestjs/common';
import type Redis from 'ioredis';
import request from 'supertest';
import { totpCode, totpStep } from '../src/auth/totp';
import { createApp } from '../src/app';
import { resetConfigForTests } from '../src/config';
import { MessagingService } from '../src/messaging/messaging.module';
import { REDIS } from '../src/redis/redis.module';

export interface TestApp {
  app: INestApplication;
  /** Supertest against the running app: http.get('/v1/health'). */
  http: ReturnType<typeof request>;
  /** The table owner's connection, for setting up data (bypasses row-level security). */
  db: Awaited<ReturnType<typeof createTestDatabase>>['db'];
  /** The last login code "sent" to a phone (memory messaging provider). */
  lastCode(phone: string): string | undefined;
  /**
   * Signs a user in through the real code flow and returns a request helper that sends their
   * access token: `const { http, userId } = await t.asUser(phone)`. Reused per phone and audience,
   * so for refresh-rotation tests use a fresh phone each time.
   */
  asUser(
    phone: string,
    audience?: 'garage' | 'web' | 'admin',
  ): Promise<{
    http: ReturnType<typeof request.agent>;
    accessToken: string;
    refreshToken: string;
    userId: string;
  }>;
  /**
   * Every log line the app wrote, as JSON strings. nestjs-pino keeps one root logger per process,
   * so when a file starts several apps, all their logs land in the first app's `logs`: assert on
   * logs in a file that starts one app.
   */
  logs: string[];
  close(): Promise<void>;
}

/** The admin refresh cookie's value from a response's Set-Cookie headers. */
export function refreshCookie(setCookie: string | string[] | undefined): string | undefined {
  const all = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = all.map((c) => /^carfax_admin_refresh=([^;]+)/.exec(c)).find(Boolean);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

/**
 * Starts the real API for one test file (api/02): its own throwaway, migrated database (connected
 * as carfax_app, like production) and its own Redis key prefix, so test files run in parallel
 * without clashing. Logs go to `logs` instead of the terminal.
 */
export async function startTestApp(
  options: { imports?: Type[]; env?: Record<string, string> } = {},
): Promise<TestApp> {
  const database = await createTestDatabase({ migrated: true });
  const prefix = `test:${randomUUID()}:`;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: String(database.app.pool.options.connectionString),
    REDIS_KEY_PREFIX: prefix,
    LOG_LEVEL: 'info',
    SENTRY_DSN: '',
    MESSAGING_PROVIDER: 'memory',
    JWT_SECRET: 'test-jwt-secret-0123456789-0123456789',
    OTP_SECRET: 'test-otp-secret-0123456789-0123456789',
    TOTP_ENCRYPTION_KEY: 'test-totp-key-0123456789-0123456789-01',
    // Per-IP limits (api/14) read X-Forwarded-For, so tests can act as different callers.
    TRUST_PROXY_HOPS: '1',
    TURNSTILE_SECRET_KEY: '',
    ...options.env,
  });
  resetConfigForTests();

  const logs: string[] = [];
  const app = await createApp({
    imports: options.imports,
    logStream: { write: (line: string) => void logs.push(line) },
  });
  await app.init();

  // Every request passes the website's human check (any token passes without a Turnstile secret).
  const http = request.agent(app.getHttpServer()).set('x-turnstile-token', 'test');
  // Each sign-in from its own address, so the per-IP OTP limit (10 an hour) isn't what's tested.
  let ip = 0;
  const nextIp = () => `10.0.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`;
  const lastCode = (phone: string) => app.get(MessagingService).lastCode(phone);
  // One sign-in per phone and audience, reused: the real API allows only 3 codes per phone per
  // 15 minutes, and access is re-checked against the database on every request anyway.
  const sessions = new Map<string, Awaited<ReturnType<TestApp['asUser']>>>();
  // Admin sign-ins (admin/05): set up the authenticator on first use, then enter its code. A code
  // can't be reused, so a second sign-in in the same 30 seconds uses the next step's code.
  const totpSecrets = new Map<string, string>();
  const passSecondFactor = async (
    phone: string,
    { status, ticket }: { status: 'setup' | 'required'; ticket: string },
  ) => {
    if (status === 'setup') {
      const setup = await http.post('/v1/auth/2fa/setup').send({ ticket }).expect(200);
      totpSecrets.set(phone, setup.body.secret);
    }
    const secret = totpSecrets.get(phone);
    if (!secret) throw new Error(`asUser: no authenticator secret known for ${phone}`);
    const step = totpStep(new Date());
    for (const s of [step, step + 1]) {
      const res = await http
        .post('/v1/auth/2fa/verify')
        .send({ ticket, code: totpCode(secret, s) });
      if (res.status === 200) return res;
    }
    throw new Error(`asUser: the authenticator code was refused for ${phone}`);
  };
  const asUser: TestApp['asUser'] = async (phone, audience = 'garage') => {
    const cached = sessions.get(`${audience}:${phone}`);
    if (cached) return cached;
    await http
      .post('/v1/auth/otp/request')
      .set('x-forwarded-for', nextIp())
      .send({ phone, audience })
      .expect(200);
    let res = await http
      .post('/v1/auth/otp/verify')
      .send({ phone, audience, code: lastCode(phone) })
      .expect(200);
    if (res.body.secondFactor) res = await passSecondFactor(phone, res.body.secondFactor);
    const session = {
      http: request
        .agent(app.getHttpServer())
        .set('authorization', `Bearer ${res.body.accessToken}`),
      accessToken: res.body.accessToken,
      // The admin panel's refresh token is only in its cookie (admin/06).
      refreshToken: res.body.refreshToken ?? refreshCookie(res.headers['set-cookie']),
      userId: res.body.user.id,
    };
    sessions.set(`${audience}:${phone}`, session);
    return session;
  };

  return {
    app,
    http,
    lastCode,
    asUser,
    db: database.db,
    logs,
    async close() {
      // Remove this file's Redis keys. KEYS patterns aren't prefixed by ioredis, so match the full prefix.
      const redis = app.get<Redis>(REDIS);
      const keys = await redis.keys(`${prefix}*`).catch(() => []);
      if (keys.length) await redis.del(...keys.map((k) => k.slice(prefix.length)));
      await app.close();
      await database.drop();
    },
  };
}
