import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { REDIS } from '../src/redis/redis.module';
import { TurnstileService } from '../src/common/throttle/turnstile.service';
import { MessagingService } from '../src/messaging/messaging.module';
import { nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';
import { TestRoutesModule } from './test-routes';
import type Redis from 'ioredis';
import request from 'supertest';

let t: TestApp;
let t2: TestApp;
beforeAll(async () => {
  t = await startTestApp({ imports: [TestRoutesModule] });
});
afterAll(async () => {
  await t?.close();
  await t2?.close();
});

const raw = () => request(t.app.getHttpServer());
const otp = (phone: string, ip: string, audience = 'garage', token?: string) => {
  const r = raw().post('/v1/auth/otp/request').set('x-forwarded-for', ip);
  if (token) r.set('x-turnstile-token', token);
  return r.send({ phone, audience });
};

describe('rate limits and abuse protection (api/14)', () => {
  it('the 4th code for one phone in 15 minutes is refused and nothing is sent', async () => {
    const phone = nextPhone();
    const sent = vi.spyOn(t.app.get(MessagingService), 'sendLoginCode');
    for (let i = 0; i < 3; i++) await otp(phone, `10.1.0.${i + 1}`).expect(200);
    const res = await otp(phone, '10.1.0.9').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(sent).toHaveBeenCalledTimes(3);
    sent.mockRestore();
  });

  it('one IP gets 10 codes an hour, whatever the phones', async () => {
    for (let i = 0; i < 10; i++) await otp(nextPhone(), '10.2.0.1').expect(200);
    await otp(nextPhone(), '10.2.0.1').expect(429);
    await otp(nextPhone(), '10.2.0.2').expect(200);
  });

  it('the website needs a human check for a code; the garage app and admin panel do not', async () => {
    const verify = vi.spyOn(t.app.get(TurnstileService), 'verify');
    const res = await otp(nextPhone(), '10.3.0.1', 'web').expect(403);
    expect(res.body.error.details).toEqual({ reason: 'human_check' });
    verify.mockResolvedValueOnce(false);
    await otp(nextPhone(), '10.3.0.1', 'web', 'forged').expect(403);
    await otp(nextPhone(), '10.3.0.1', 'web', 'good').expect(200);
    await otp(nextPhone(), '10.3.0.1', 'garage').expect(200);
    expect(verify).toHaveBeenCalledTimes(3);
    verify.mockRestore();
  });

  it('search: 5 free tries, then a valid Turnstile token, and 20 an hour at most', async () => {
    const search = (token?: string) => {
      const r = raw().get('/v1/test/search').set('x-forwarded-for', '10.4.0.1');
      return token ? r.set('x-turnstile-token', token) : r;
    };
    for (let i = 0; i < 5; i++) await search().expect(200);
    const refused = await search().expect(403);
    expect(refused.body.error.details).toEqual({ reason: 'human_check' });
    const verify = vi.spyOn(t.app.get(TurnstileService), 'verify').mockResolvedValueOnce(false);
    await search('expired').expect(403);
    verify.mockRestore();
    for (let i = 8; i <= 20; i++) await search('ok').expect(200);
    await search('ok').expect(429);
    // Another caller is unaffected.
    await raw().get('/v1/test/search').set('x-forwarded-for', '10.4.0.2').expect(200);
  });

  it('a window resets: the counter expires with it', async () => {
    const redis = t.app.get<Redis>(REDIS);
    for (let i = 0; i < 10; i++) await otp(nextPhone(), '10.5.0.1').expect(200);
    await otp(nextPhone(), '10.5.0.1').expect(429);
    expect(await redis.ttl('rl:otpRequestIp:10.5.0.1')).toBeGreaterThan(3500);
    await redis.del('rl:otpRequestIp:10.5.0.1'); // as if the hour had passed
    await otp(nextPhone(), '10.5.0.1').expect(200);
  });

  it('blocked IPs and phones are refused', async () => {
    const redis = t.app.get<Redis>(REDIS);
    await redis.sadd('blocked:ips', '10.6.0.66');
    await raw().get('/v1/health').set('x-forwarded-for', '10.6.0.66').expect(403);
    const phone = nextPhone();
    await redis.sadd('blocked:phones', phone);
    await otp(phone, '10.6.0.1').expect(403);
  });

  it('limits hold across two API instances sharing Redis', async () => {
    const prefix = process.env.REDIS_KEY_PREFIX!;
    t2 = await startTestApp({ env: { REDIS_KEY_PREFIX: prefix } });
    const other = request(t2.app.getHttpServer());
    for (let i = 0; i < 10; i++) {
      const app = i % 2 ? other : raw();
      await app
        .post('/v1/auth/otp/request')
        .set('x-forwarded-for', '10.7.0.1')
        .send({ phone: nextPhone(), audience: 'garage' })
        .expect(200);
    }
    await other
      .post('/v1/auth/otp/request')
      .set('x-forwarded-for', '10.7.0.1')
      .send({ phone: nextPhone(), audience: 'garage' })
      .expect(429);
  });

  it('security headers are set, and bodies over 1 MB are refused', async () => {
    const res = await raw().get('/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    const big = await raw()
      .post('/v1/auth/otp/request')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ phone: 'x'.repeat(1_100_000) }));
    expect(big.status).toBe(413);
  });
});
