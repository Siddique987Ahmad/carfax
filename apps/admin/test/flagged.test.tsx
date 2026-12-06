import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOverdue, waitingLabel } from '@/lib/jobs';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const job = (id: string, codes: string[], h: number, garage = 'Queue Motors') => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  serviceDate: '2026-12-01',
  regNo: `LEB${id}${id}${id}`,
  odometerKm: 50000,
  car: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Toyota Corolla', year: 2018 },
  garage: { id: '00000000-0000-4000-8000-0000000000a1', name: garage, city: 'Lahore' },
  codes,
  flaggedAt: hoursAgo(h),
});
const counts = {
  total: 3,
  byCode: {
    MILEAGE_DROP: 2,
    NO_PHOTO: 1,
    OCR_MISMATCH: 0,
    MANY_JOBS_SHORT_TIME: 0,
    FAR_FROM_GARAGE: 0,
    PHOTO_METADATA_MISMATCH: 0,
  },
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
const calls = (path: string) =>
  fetchMock.mock.calls
    .map(([r]) => new URL(r.url))
    .filter((u) => u.pathname === path)
    .map((u) => Object.fromEntries(u.searchParams));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (path === '/v1/admin/jobs/flagged/counts') return json(200, counts);
    if (path === '/v1/admin/jobs/flagged')
      return json(200, {
        items: [job('1', ['MILEAGE_DROP', 'NO_PHOTO'], 50), job('2', ['MILEAGE_DROP'], 3)],
        total: 2,
        page: 1,
        pageSize: 25,
      });
    return json(200, { status: 'ok', checks: { database: 'up', redis: 'up' } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('flagged jobs queue (admin/09)', () => {
  it('lists the jobs with their flags and wait, the old one in amber', async () => {
    renderApp('/jobs/flagged');
    expect((await screen.findAllByText('LEB111')).length).toBeGreaterThan(0);
    expect(calls('/v1/admin/jobs/flagged')[0]).toEqual({ page: '1', pageSize: '25' });
    const old = screen.getAllByText('waiting 2 days')[0]!;
    expect(old.className).toMatch(/text-warning-700/);
    expect(screen.getAllByText('waiting 3 hours')[0]!.className).not.toMatch(/warning/);
    expect(screen.getAllByText('Mileage drop').length).toBeGreaterThan(0);
  });

  it('tabs show counts (only codes with jobs) and filter by code, in the URL', async () => {
    const { router } = renderApp('/jobs/flagged');
    const tabs = within(await screen.findByRole('navigation', { name: 'Flag' }));
    await tabs.findByText('Mileage drop');
    expect(tabs.getByRole('button', { name: /All\s*3/ })).toBeTruthy();
    expect(tabs.getByRole('button', { name: /No photo\s*1/ })).toBeTruthy();
    expect(tabs.queryByText('Many visits')).toBeNull();
    fireEvent.click(tabs.getByRole('button', { name: /Mileage drop\s*2/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?code=MILEAGE_DROP'));
    await waitFor(() =>
      expect(calls('/v1/admin/jobs/flagged').at(-1)).toMatchObject({ code: 'MILEAGE_DROP' }),
    );
  });

  it('the menu badge shows the waiting count', async () => {
    renderApp('/cars');
    const menu = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(await menu.findByLabelText('3 waiting')).toBeTruthy();
  });

  it('clicking a garage narrows to it; a row opens the review page', async () => {
    const { router } = renderApp('/jobs/flagged');
    const garage = (await screen.findAllByTitle('Only this garage'))[0]!;
    fireEvent.click(garage);
    await waitFor(() =>
      expect(router.state.location.search).toBe('?garage=00000000-0000-4000-8000-0000000000a1'),
    );
    await waitFor(() =>
      expect(calls('/v1/admin/jobs/flagged/counts').at(-1)).toMatchObject({
        garageId: '00000000-0000-4000-8000-0000000000a1',
      }),
    );
    expect(await screen.findByRole('button', { name: /Garage: Queue Motors/ })).toBeTruthy();
    fireEvent.click(screen.getAllByText('LEB222')[0]!);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/jobs/00000000-0000-4000-8000-000000000002'),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([r]) =>
          r.url.endsWith('/v1/admin/jobs/00000000-0000-4000-8000-000000000002'),
        ),
      ).toBe(true),
    );
  });
});

describe('waiting labels', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  it('reads naturally and turns overdue after 24 hours', () => {
    expect(waitingLabel('2026-12-05T11:30:00Z', now)).toBe('waiting under an hour');
    expect(waitingLabel('2026-12-05T11:00:00Z', now)).toBe('waiting 1 hour');
    expect(waitingLabel('2026-12-04T13:00:00Z', now)).toBe('waiting 23 hours');
    expect(waitingLabel('2026-12-03T12:00:00Z', now)).toBe('waiting 2 days');
    expect(isOverdue('2026-12-04T13:00:00Z', now)).toBe(false);
    expect(isOverdue('2026-12-04T11:00:00Z', now)).toBe(true);
  });
});
