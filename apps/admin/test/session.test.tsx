import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeNext } from '@/auth/session';
import { tokenStore } from '@/lib/api';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthorized = () =>
  json(401, { error: { code: 'UNAUTHORIZED', message: 'Sign in again', requestId: 'r' } });
const health = { status: 'ok', checks: { database: 'up', redis: 'up' } };

/** Answers by path; each path's answers are used in order, the last one repeats. */
let answers: Record<string, (() => Response)[]> = {};
const fetchMock = vi.fn(async (r: Request) => {
  const list = answers[new URL(r.url).pathname] ?? [() => json(404, {})];
  return (list.length > 1 ? list.shift()! : list[0]!)();
});
const calls = (path: string) =>
  fetchMock.mock.calls.map(([r]) => r).filter((r) => new URL(r.url).pathname === path);

beforeEach(() => {
  fetchMock.mockClear();
  answers = {
    '/v1/health': [() => json(200, health)],
    '/v1/auth/me': [() => json(200, teamMember(['ops'], 'Ops Person'))],
    '/v1/auth/refresh': [() => json(200, { accessToken: 'fresh', expiresIn: 900 })],
    '/v1/auth/logout': [() => new Response(null, { status: 204 })],
  };
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  tokenStore.set(null);
});

describe('keeping the session (admin/06)', () => {
  it('a reload signs back in from the refresh cookie and stays on the page', async () => {
    renderApp('/cars', { status: 'unknown' });
    expect(await screen.findByRole('heading', { name: 'Cars' })).toBeTruthy();
    const [refresh] = calls('/v1/auth/refresh');
    expect(refresh!.credentials).toBe('include');
    expect(await refresh!.clone().json()).toEqual({ audience: 'admin' });
    expect(tokenStore.get()).toBe('fresh');
    expect(calls('/v1/auth/me')[0]!.headers.get('authorization')).toBe('Bearer fresh');
  });

  it('no session: to /login, remembering the page', async () => {
    answers['/v1/auth/refresh'] = [unauthorized];
    const { router } = renderApp('/cars?q=lahore', { status: 'unknown' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/cars?q=lahore')}`);
  });

  it('an expired access token is refreshed silently and the request sent again', async () => {
    tokenStore.set('old');
    answers['/v1/health'] = [unauthorized, () => json(200, health)];
    renderApp('/');
    expect(await screen.findByText('OK')).toBeTruthy();
    const [first, retry] = calls('/v1/health');
    expect(first!.headers.get('authorization')).toBe('Bearer old');
    expect(retry!.headers.get('authorization')).toBe('Bearer fresh');
    expect(calls('/v1/auth/refresh')).toHaveLength(1);
  });

  it('when the refresh fails too: "session expired", then sign in and come back', async () => {
    tokenStore.set('old');
    answers['/v1/health'] = [unauthorized];
    answers['/v1/auth/refresh'] = [unauthorized];
    const { router } = renderApp('/');
    expect(await screen.findByText('Session expired')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Sign in again' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?next=%2F');
  });

  it('/login when already signed in goes to the page asked for', async () => {
    const { router } = renderApp('/login?next=%2Fcars');
    await waitFor(() => expect(router.state.location.pathname).toBe('/cars'));
  });

  it('sign out: the API revokes the cookie, the token is dropped, back to /login', async () => {
    tokenStore.set('token');
    const { router } = renderApp('/');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Account' }), { button: 0 });
    expect(await screen.findByText('Super admin')).toBeTruthy();
    fireEvent.click(await screen.findByRole('menuitem', { name: /Sign out/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    const [logout] = calls('/v1/auth/logout');
    expect(logout!.credentials).toBe('include');
    expect(await logout!.clone().json()).toEqual({ audience: 'admin' });
    expect(tokenStore.get()).toBeNull();
  });

  it('signing out in another tab signs out this one', async () => {
    const { router } = renderApp('/');
    await screen.findByRole('heading', { name: 'Dashboard' });
    const other = new BroadcastChannel('carfax-admin-session');
    await act(async () => {
      other.postMessage('signed-out');
      await new Promise((r) => setTimeout(r, 50));
    });
    other.close();
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});

describe('roles (admin/06)', () => {
  const support = { status: 'signedIn', user: teamMember(['support']) } as const;

  it('support sees no super-admin sections in the menu', () => {
    renderApp('/', support);
    const menu = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(menu.getByRole('link', { name: 'Garages' })).toBeTruthy();
    expect(menu.queryByRole('link', { name: 'Team' })).toBeNull();
    expect(menu.queryByRole('link', { name: 'Audit log' })).toBeNull();
  });

  it('support opening a super-admin page by URL gets "Not allowed"', () => {
    renderApp('/team', support);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Team' })).toBeNull();
  });

  it('a super admin sees and opens them', () => {
    renderApp('/audit');
    const menu = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(menu.getByRole('link', { name: 'Team' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Audit log' })).toBeTruthy();
  });
});

describe('safeNext', () => {
  it('only returns paths inside the app', () => {
    expect(safeNext('/cars?q=1')).toBe('/cars?q=1');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});
