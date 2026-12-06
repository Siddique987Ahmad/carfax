import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plotAroundPin } from '@/lib/garages';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '00000000-0000-4000-8000-0000000000b2';
const days = Array.from({ length: 30 }, (_, i) => ({
  date: `2026-11-${String(6 + i).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01'),
  jobs: i % 3,
}));
const detail = (over: Record<string, unknown> = {}) => ({
  id: ID,
  name: 'Pin Motors',
  city: 'Lahore',
  address: 'Gulberg III',
  location: { lat: 31.5104, lng: 74.3416 },
  status: 'pending',
  statusReason: null,
  statusChangedAt: null,
  trustScore: 100,
  billSendMethod: 'wa_me',
  reminderSendMethod: 'wa_me',
  showNameInReports: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  owner: { id: '00000000-0000-4000-8000-0000000000c3', name: 'Ali', phone: '+923001112223' },
  staff: [
    {
      id: '00000000-0000-4000-8000-0000000000c3',
      name: 'Ali',
      phone: '+923001112223',
      role: 'owner',
      isActive: true,
      lastLoginAt: null,
      joinedAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  stats: { jobsTotal: 9, jobsLast7Days: 3, jobsLast30Days: 9, flaggedJobs: 1, lastJobDate: null },
  jobsPerDay: days,
  recentJobs: [
    {
      id: '00000000-0000-4000-8000-0000000000d4',
      serviceDate: '2026-12-04',
      regNo: 'LEA1234',
      car: 'Toyota Corolla',
      status: 'approved',
      odometerKm: 42000,
      totalPkr: 3500,
    },
  ],
  photoPoints: [
    {
      jobId: '00000000-0000-4000-8000-0000000000d4',
      takenAt: '2026-12-04T09:00:00.000Z',
      lat: 31.511,
      lng: 74.342,
      distanceKm: 0.1,
      far: false,
    },
    {
      jobId: '00000000-0000-4000-8000-0000000000d5',
      takenAt: '2026-12-03T09:00:00.000Z',
      lat: 24.86,
      lng: 67.0,
      distanceKm: 1031.4,
      far: true,
    },
  ],
  farPhotos: 1,
  history: [],
  ...over,
});

const trust = {
  score: 61,
  reasons: [
    { code: 'flagged', penalty: 23, text: '38% of jobs flagged in 30 days' },
    { code: 'noPhoto', penalty: 16, text: '40% of jobs without an odometer photo in 30 days' },
  ],
  stats: {
    jobs: 13,
    rejected: 0,
    flagged: 5,
    noPhoto: 5,
    photosWithLocation: 8,
    farPhotos: 0,
    topCarJobs: 1,
  },
  spotChecks: [
    {
      id: '00000000-0000-4000-8000-0000000000e1',
      visitedAt: '2026-11-20T09:00:00.000Z',
      result: 'issues',
      notes: 'No camera at the counter',
      by: 'Visitor',
    },
  ],
  excludedJobs: 0,
  approvedJobs: 9,
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (path === `/v1/admin/garages/${ID}`) return json(200, detail());
    if (path === `/v1/admin/garages/${ID}/trust`) return json(200, trust);
    if (path === `/v1/admin/garages/${ID}/approve`)
      return json(200, {
        status: 'active',
        statusReason: 'x',
        statusChangedAt: new Date().toISOString(),
      });
    return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('garage detail (admin/08)', () => {
  it('shows profile, the location warning, activity, staff and recent jobs', async () => {
    renderApp(`/garages/${ID}`);
    expect(await screen.findByRole('heading', { name: 'Pin Motors' })).toBeTruthy();
    expect(screen.getByText('Gulberg III')).toBeTruthy();
    expect(
      screen.getByText(/1 of the last 2 odometer photos were taken more than 2 km/),
    ).toBeTruthy();
    const far = within(screen.getByRole('list', { name: 'Photos far from the garage' }));
    expect(far.getByRole('link', { name: '1031.4 km away' }).getAttribute('href')).toBe(
      'https://www.google.com/maps/search/?api=1&query=24.86,67',
    );
    expect(
      screen.getByRole('img', {
        name: `${days.reduce((s, d) => s + d.jobs, 0)} jobs in the last 30 days`,
      }),
    ).toBeTruthy();
    expect(screen.getByText('LEA1234')).toBeTruthy();
    expect(screen.getByText('Never signed in')).toBeTruthy();
  });

  it('approve needs a reason, calls the API, and refreshes the page', async () => {
    renderApp(`/garages/${ID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(screen.queryByRole('button', { name: 'Reactivate' })).toBeNull();
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Visited on site, papers checked' },
    });
    fireEvent.click(confirm);
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([r]) => r.url.endsWith('/approve'));
      expect(call).toBeTruthy();
    });
    const [req] = fetchMock.mock.calls.find(([r]) => r.url.endsWith('/approve'))!;
    expect(await req.clone().json()).toEqual({ reason: 'Visited on site, papers checked' });
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([r]) => r.url.endsWith(ID)).length).toBeGreaterThan(1),
    );
  });

  it('support sees the page but no action buttons', async () => {
    renderApp(`/garages/${ID}`, { status: 'signedIn', user: teamMember(['support']) });
    expect(await screen.findByRole('heading', { name: 'Pin Motors' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });

  it('a suspended garage shows its reason and only Reactivate', async () => {
    fetchMock.mockImplementation(async () =>
      json(
        200,
        detail({
          status: 'suspended',
          statusReason: 'Fake photos',
          statusChangedAt: '2026-12-02T10:00:00.000Z',
        }),
      ),
    );
    renderApp(`/garages/${ID}`);
    expect(await screen.findByText(/Fake photos/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });

  it('a row in the list opens the garage', async () => {
    fetchMock.mockImplementation(async (r) =>
      new URL(r.url).pathname === '/v1/admin/garages'
        ? json(200, {
            items: [
              {
                id: ID,
                name: 'Pin Motors',
                city: 'Lahore',
                status: 'pending',
                trustScore: 100,
                createdAt: '2026-12-01T10:00:00.000Z',
                ownerName: 'Ali',
                ownerPhone: '+923001112223',
                jobsLast7Days: 0,
                lastJobDate: null,
              },
            ],
            total: 1,
            page: 1,
            pageSize: 25,
          })
        : json(200, detail()),
    );
    const { router } = renderApp('/garages');
    fireEvent.click((await screen.findAllByText('Pin Motors'))[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/garages/${ID}`));
  });
});

describe('plotAroundPin', () => {
  it('puts the pin in the middle and keeps far points inside the square', () => {
    const pin = { lat: 31.5, lng: 74.3 };
    const [same, north, far] = plotAroundPin(
      pin,
      [pin, { lat: 31.509, lng: 74.3 }, { lat: 24.86, lng: 67 }],
      200,
    );
    expect(same).toEqual({ x: 100, y: 100 });
    expect(north!.y).toBeLessThan(100);
    expect(far!.x).toBeGreaterThanOrEqual(0);
    expect(far!.y).toBeLessThanOrEqual(200);
  });
});

describe('trust and spot-checks (admin/15)', () => {
  const posted = async (end: string) => {
    let body: unknown;
    await waitFor(async () => {
      const call = fetchMock.mock.calls.find(
        ([r]) => r.method === 'POST' && new URL(r.url).pathname.endsWith(end),
      );
      expect(call).toBeTruthy();
      body = await call![0].clone().json();
    });
    return body;
  };

  it('shows the score, the reasons and past visits', async () => {
    renderApp(`/garages/${ID}`);
    const reasons = within(await screen.findByRole('list', { name: 'Why the score is lower' }));
    expect(reasons.getByText(/38% of jobs flagged in 30 days/)).toBeTruthy();
    const visits = within(screen.getByRole('list', { name: 'Spot-check visits' }));
    expect(visits.getByText('Issues found')).toBeTruthy();
    expect(visits.getByText('No camera at the counter')).toBeTruthy();
  });

  it('logging a removal asks what happens to its past jobs', async () => {
    renderApp(`/garages/${ID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: /Removed/ }));
    const save = dialog.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('radio', { name: 'Take them out of reports' }));
    fireEvent.change(dialog.getByLabelText('Notes'), { target: { value: 'Fake jobs' } });
    fireEvent.click(save);
    expect(await posted('/spot-checks')).toMatchObject({
      result: 'removed',
      excludeJobs: true,
      notes: 'Fake jobs',
    });
  });

  it('support sees the trust section without the buttons', async () => {
    renderApp(`/garages/${ID}`, { status: 'signedIn', user: teamMember(['support']) });
    await screen.findByRole('list', { name: 'Why the score is lower' });
    expect(screen.queryByRole('button', { name: 'Log a visit' })).toBeNull();
    expect(screen.queryByRole('button', { name: /out of reports/ })).toBeNull();
  });
});
