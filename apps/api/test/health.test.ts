import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './harness';

describe('GET /v1/health', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('reports the database and Redis as up', async () => {
    const res = await t.http.get('/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
  });

  it('lets the local admin app and website call it from the browser (CORS), and no other site', async () => {
    const pre = await t.http
      .options('/v1/health')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(pre.headers['access-control-allow-headers']).toMatch(/authorization/i);
    const web = await t.http.get('/v1/health').set('Origin', 'http://localhost:3001');
    expect(web.headers['access-control-allow-origin']).toBe('http://localhost:3001');
    const other = await t.http.get('/v1/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends a request id back on every response', async () => {
    const res = await t.http.get('/v1/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('GET /v1/health with Redis unreachable', () => {
  let t: TestApp;
  beforeAll(async () => {
    // Nothing listens on this port.
    t = await startTestApp({ env: { REDIS_URL: 'redis://127.0.0.1:6390' } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('answers 503 quickly, naming what is down', async () => {
    const started = Date.now();
    const res = await t.http.get('/v1/health').expect(503);
    expect(res.body).toEqual({ status: 'degraded', checks: { database: 'up', redis: 'down' } });
    expect(Date.now() - started).toBeLessThan(2500);
  });
});

describe('CORS with CORS_ORIGINS set', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp({
      env: { CORS_ORIGINS: 'https://admin.example.pk/, https://example.pk' },
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('allows exactly the listed origins', async () => {
    for (const origin of ['https://admin.example.pk', 'https://example.pk']) {
      const res = await t.http.get('/v1/health').set('Origin', origin);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
    const local = await t.http.get('/v1/health').set('Origin', 'http://localhost:5173');
    expect(local.headers['access-control-allow-origin']).toBeUndefined();
  });
});
