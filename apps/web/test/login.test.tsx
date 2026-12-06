import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider, SIGNED_IN_HINT } from '@/auth/session';
import { AccountMenu, displayPhone } from '@/components/AccountMenu';
import { SignedInGate } from '@/components/SignedInGate';
import { accountTexts, loginTexts } from '@/lib/login';

const track = vi.fn();
vi.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => track(...a) }));

type Route = (req: Request, body: unknown) => { status: number; body?: unknown };
const calls: { path: string; req: Request; body: unknown }[] = [];
let routes: Record<string, Route> = {};

beforeEach(() => {
  calls.length = 0;
  track.mockReset();
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://site.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (req: Request) => {
      const path = new URL(req.url).pathname;
      const text = await req.clone().text();
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ path, req, body });
      const route = routes[path];
      const res = route ? route(req, body) : { status: 404, body: {} };
      return res.body === undefined
        ? new Response(null, { status: res.status })
        : Response.json(res.body, { status: res.status });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const me = {
  id: crypto.randomUUID(),
  phone: '+923001234567',
  name: null,
  roles: ['buyer'],
  garages: [],
};
const signedOut = { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'x' } } };
const tokens = { status: 200, body: { accessToken: 'access-1', expiresIn: 900 } };

function page() {
  return render(
    <SessionProvider>
      <AccountMenu texts={accountTexts('en')} reportsHref="/account/reports" />
      <SignedInGate login={loginTexts('en')} locale="en" loading="Loading">
        <p>The report for LEA1234</p>
      </SignedInGate>
    </SessionProvider>,
  );
}

describe('buyer login (web/08)', () => {
  it('a signed-out buyer signs in by code and sees the same page, with the account menu', async () => {
    routes = {
      '/v1/auth/refresh': () => signedOut,
      '/v1/auth/otp/request': () => ({ status: 200, body: { sent: true, expiresInSeconds: 300 } }),
      '/v1/auth/otp/verify': () => tokens,
      '/v1/auth/me': () => ({ status: 200, body: me }),
    };
    page();
    fireEvent.change(await screen.findByLabelText('Mobile number'), {
      target: { value: '0300-1234567' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Send code' }));
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText('The report for LEA1234');

    const request = calls.find((c) => c.path === '/v1/auth/otp/request')!;
    expect(request.body).toMatchObject({ phone: '+923001234567', audience: 'web', language: 'en' });
    expect(request.req.headers.get('x-turnstile-token')).toBeTruthy();
    const verify = calls.find((c) => c.path === '/v1/auth/otp/verify')!;
    // The API sets the refresh cookie on this answer, so it must be a credentialed request.
    expect(verify.req.credentials).toBe('include');
    const meCall = calls.find((c) => c.path === '/v1/auth/me')!;
    expect(meCall.req.headers.get('authorization')).toBe('Bearer access-1');
    expect(screen.getByText('0300 1234567')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My reports' })).toBeTruthy();
    expect(localStorage.getItem(SIGNED_IN_HINT)).toBe('1');
    expect(track.mock.calls).toEqual([
      ['login_start', {}],
      ['login_done', {}],
    ]);
  });

  it('reloading keeps the session: the refresh cookie gets a new access token', async () => {
    localStorage.setItem(SIGNED_IN_HINT, '1');
    routes = {
      '/v1/auth/refresh': () => tokens,
      '/v1/auth/me': () => ({ status: 200, body: me }),
    };
    page();
    await screen.findByText('The report for LEA1234');
    const refresh = calls.find((c) => c.path === '/v1/auth/refresh')!;
    expect(refresh.req.credentials).toBe('include');
    expect(refresh.body).toEqual({ audience: 'web' });
  });

  it('logout ends the session and asks to sign in again', async () => {
    localStorage.setItem(SIGNED_IN_HINT, '1');
    routes = {
      '/v1/auth/refresh': () => tokens,
      '/v1/auth/me': () => ({ status: 200, body: me }),
      '/v1/auth/logout': () => ({ status: 204 }),
    };
    page();
    await screen.findByText('The report for LEA1234');
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await screen.findByLabelText('Mobile number');
    const logout = calls.find((c) => c.path === '/v1/auth/logout')!;
    expect(logout.req.credentials).toBe('include');
    expect(screen.queryByText('The report for LEA1234')).toBeNull();
    expect(localStorage.getItem(SIGNED_IN_HINT)).toBeNull();
  });

  it('a visitor who never signed in costs no refresh request', async () => {
    routes = {};
    page();
    await screen.findByLabelText('Mobile number');
    expect(calls).toEqual([]);
  });

  it('a wrong code says how many tries are left; a bad number is caught before sending', async () => {
    routes = {
      '/v1/auth/refresh': () => signedOut,
      '/v1/auth/otp/request': () => ({ status: 200, body: { sent: true, expiresInSeconds: 300 } }),
      '/v1/auth/otp/verify': () => ({
        status: 400,
        body: { error: { code: 'OTP_INVALID', message: 'x', details: { attemptsLeft: 3 } } },
      }),
    };
    page();
    fireEvent.change(await screen.findByLabelText('Mobile number'), {
      target: { value: '042 123' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Pakistani mobile');
    expect(calls.some((c) => c.path === '/v1/auth/otp/request')).toBe(false);

    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '03001234567' } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send code' })).toHaveProperty('disabled', false),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That code is wrong. 3 tries left.',
    );
  });

  it('shows Pakistani numbers the local way', () => {
    expect(displayPhone('+923001234567')).toBe('0300 1234567');
  });
});
