import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ApiRequestError, createApiClient, type Schema, unwrap } from '../src/index';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('the API client', () => {
  it('calls the API under its base URL, with the access token when there is one', async () => {
    const fetch = vi.fn(async (_req: Request) =>
      json(200, { status: 'ok', checks: { database: 'up', redis: 'up' } }),
    );
    let token: string | null = null;
    const api = createApiClient({ baseUrl: 'http://api.test/', getToken: () => token, fetch });

    const health = await unwrap(api.GET('/v1/health'));
    expect(health).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
    expect(fetch.mock.calls[0]![0].url).toBe('http://api.test/v1/health');
    expect(fetch.mock.calls[0]![0].headers.get('authorization')).toBeNull();

    token = 'abc';
    await api.GET('/v1/health');
    expect(fetch.mock.calls[1]![0].headers.get('authorization')).toBe('Bearer abc');
  });

  it("an API error becomes an ApiRequestError with the API's code, message and request id", async () => {
    const api = createApiClient({
      baseUrl: 'http://api.test',
      fetch: async () =>
        json(403, { error: { code: 'FORBIDDEN', message: 'Not allowed', requestId: 'req-1' } }),
    });
    const error = await unwrap(api.GET('/v1/health')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Not allowed',
      requestId: 'req-1',
    });
  });

  it('a server that cannot be reached, or answers something else, still gives a readable error', async () => {
    const down = createApiClient({
      baseUrl: 'http://api.test',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(unwrap(down.GET('/v1/health'))).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK',
    });
    const proxy = createApiClient({
      baseUrl: 'http://api.test',
      fetch: async () => new Response('<html>Bad gateway</html>', { status: 502 }),
    });
    await expect(unwrap(proxy.GET('/v1/health'))).rejects.toMatchObject({
      status: 502,
      code: 'UNKNOWN',
      message: 'The server answered 502',
    });
  });

  it('types come from the API: the health body is exactly what the API declares', () => {
    expectTypeOf<Schema<'HealthDto'>['status']>().toEqualTypeOf<'ok' | 'degraded'>();
  });
});
