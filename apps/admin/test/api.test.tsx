import { ApiRequestError } from '@carfax/api-client';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { fetchHealth, type Health } from '@/lib/health';
import { tokenStore } from '@/lib/api';
import { createQueryClient, errorMessage } from '@/lib/query';
import { renderApp } from './render';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (orig) => ({
  ...(await orig<typeof import('sonner')>()),
  toast: Object.assign(vi.fn(), { error: toastError, info: vi.fn(), success: vi.fn() }),
}));

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn<(r: Request) => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset();
  toastError.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  tokenStore.set(null);
});

const checks = { database: 'up', redis: 'up' } as const;

describe('the API client in the app', () => {
  it('calls the configured API, with the token when signed in', async () => {
    fetchMock.mockResolvedValue(json(200, { status: 'ok', checks }));
    tokenStore.set('abc');
    expect(await fetchHealth()).toEqual({ status: 'ok', checks });
    const req = fetchMock.mock.calls[0]![0];
    expect(req.url).toBe('http://api.test/v1/health');
    expect(req.headers.get('authorization')).toBe('Bearer abc');
  });

  it('a 503 health answer is "degraded", not an error', async () => {
    fetchMock.mockResolvedValue(
      json(503, { status: 'degraded', checks: { ...checks, redis: 'down' } }),
    );
    expect((await fetchHealth()).status).toBe('degraded');
    expectTypeOf<Health['status']>().toEqualTypeOf<'ok' | 'degraded'>();
  });

  it('an API error body becomes an ApiRequestError with its code and request id', async () => {
    fetchMock.mockResolvedValue(
      json(500, { error: { code: 'INTERNAL', message: 'Boom', requestId: 'r1' } }),
    );
    const e = await fetchHealth().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiRequestError);
    expect(e).toMatchObject({ status: 500, code: 'INTERNAL', requestId: 'r1' });
    expect(errorMessage(e)).toBe('Boom (ref r1)');
  });
});

describe('the home page health card', () => {
  it('shows the checks', async () => {
    fetchMock.mockResolvedValue(json(200, { status: 'ok', checks }));
    renderApp('/');
    expect(await screen.findByText('OK')).toBeTruthy();
    expect(screen.getAllByText('up')).toHaveLength(2);
  });

  it('shows "can’t reach" on a network failure, without a toast (it shows its own error)', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderApp('/');
    expect(await screen.findByText(/Can’t reach the server/)).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe('the query client', () => {
  it('toasts a failed query and does not retry a 4xx', async () => {
    const { client } = renderApp('/login');
    const fn = vi.fn(() => Promise.reject(new ApiRequestError(404, 'NOT_FOUND', 'Gone')));
    await client.fetchQuery({ queryKey: ['x'], queryFn: fn }).catch(() => {});
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Gone'));

    const retry = createQueryClient().getDefaultOptions().queries!.retry as (
      n: number,
      e: unknown,
    ) => boolean;
    expect(retry(0, new ApiRequestError(404, 'NOT_FOUND', 'Gone'))).toBe(false);
    expect(retry(0, new ApiRequestError(503, 'UNAVAILABLE', 'Down'))).toBe(true);
    expect(retry(2, new ApiRequestError(0, 'NETWORK', 'x'))).toBe(false);
  });
});
