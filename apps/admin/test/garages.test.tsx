import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysSince, isStale, lastJobLabel } from '@/lib/garages';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const today = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
const garage = (over: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  name: 'Ali Motors',
  city: 'Lahore',
  status: 'pending',
  trustScore: 100,
  createdAt: '2026-12-01T10:00:00.000Z',
  ownerName: 'Ali',
  ownerPhone: '+923001112223',
  jobsLast7Days: 4,
  lastJobDate: today(),
  ...over,
});

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
const listCalls = () =>
  fetchMock.mock.calls
    .map(([r]) => new URL(r.url))
    .filter((u) => u.pathname === '/v1/admin/garages')
    .map((u) => Object.fromEntries(u.searchParams));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () =>
    json(200, { items: [garage()], total: 1, page: 1, pageSize: 25 }),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('garages list (admin/07)', () => {
  it('opens on Pending, newest first, and shows the activity', async () => {
    renderApp('/garages');
    expect((await screen.findAllByText('Ali Motors')).length).toBeGreaterThan(0);
    expect(listCalls()[0]).toEqual({
      status: 'pending',
      sort: 'newest',
      page: '1',
      pageSize: '25',
    });
    expect(screen.getByRole('button', { name: 'Pending' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getAllByText('Today').length).toBeGreaterThan(0);
  });

  it('tabs, city and search go in the URL and into the request', async () => {
    const { router } = renderApp('/garages');
    await screen.findAllByText('Ali Motors');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=all'));
    await waitFor(() => expect(listCalls().at(-1)).not.toHaveProperty('status'));

    fireEvent.change(screen.getByPlaceholderText('Name or owner’s phone'), {
      target: { value: '0300' },
    });
    await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ q: '0300' }), {
      timeout: 2000,
    });
    expect(router.state.location.search).toContain('search=0300');
  });

  it('a URL with filters loads them (a shared link opens the same list)', async () => {
    renderApp('/garages?status=active&city=Karachi&sort=least_active&page=2');
    await screen.findAllByText('Ali Motors');
    expect(listCalls()[0]).toEqual({
      status: 'active',
      city: 'Karachi',
      sort: 'least_active',
      page: '2',
      pageSize: '25',
    });
  });

  it('an empty Pending tab says nobody is waiting', async () => {
    fetchMock.mockImplementation(async () =>
      json(200, { items: [], total: 0, page: 1, pageSize: 25 }),
    );
    renderApp('/garages');
    expect(await screen.findByText('No garages waiting')).toBeTruthy();
  });

  it('support can open it (garages.view)', async () => {
    renderApp('/garages', {
      status: 'signedIn',
      user: { id: 'x', phone: '+923000000003', name: 'S', roles: ['support'], garages: [] },
    });
    expect((await screen.findAllByText('Ali Motors')).length).toBeGreaterThan(0);
  });
});

describe('activity labels', () => {
  const now = new Date('2026-12-05T08:00:00Z');
  it('says how long since the last job', () => {
    expect(daysSince('2026-12-01', now)).toBe(4);
    expect(lastJobLabel(null, now)).toBe('Never');
    expect(lastJobLabel('2026-12-05', now)).toBe('Today');
    expect(lastJobLabel('2026-12-04', now)).toBe('Yesterday');
    expect(lastJobLabel('2026-11-20', now)).toBe('15 days ago');
  });
  it('an active garage silent for 14 days (or never logged) is flagged; others are not', () => {
    expect(isStale({ status: 'active', lastJobDate: '2026-11-21' }, now)).toBe(true);
    expect(isStale({ status: 'active', lastJobDate: null }, now)).toBe(true);
    expect(isStale({ status: 'active', lastJobDate: '2026-11-25' }, now)).toBe(false);
    expect(isStale({ status: 'pending', lastJobDate: null }, now)).toBe(false);
  });
});
