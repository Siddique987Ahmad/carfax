import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canSearch, type CarJob, reportNote, visibleJobs } from '@/lib/cars';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CAR = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const G = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Pin Motors', city: 'Lahore' };
const job = (id: string, over: Partial<CarJob>): CarJob => ({
  id: `00000000-0000-4000-8000-0000000000${id}`,
  carId: CAR,
  serviceDate: '2026-01-01',
  regNo: 'LEA1234',
  odometerKm: 10_000,
  status: 'approved',
  excludedFromReports: false,
  inReport: true,
  garage: G,
  workTypes: ['oil_change'],
  openFlags: [],
  editedFields: [],
  ...over,
});
const JOBS = [
  job('c1', { serviceDate: '2026-01-10', odometerKm: 20_000 }),
  job('c2', {
    serviceDate: '2026-03-10',
    odometerKm: 18_000,
    status: 'flagged',
    inReport: false,
    openFlags: ['MILEAGE_DROP'],
  }),
  job('c3', { serviceDate: '2026-04-10', odometerKm: 1_000, status: 'rejected', inReport: false }),
];
const detail = {
  id: CAR,
  name: 'Toyota Corolla',
  make: 'Toyota',
  model: 'Corolla',
  year: 2018,
  chassisNo: 'NZE1610123456',
  createdAt: '2025-01-01T00:00:00.000Z',
  mergedInto: null,
  registrations: [
    {
      regNo: 'LEA1234',
      regYear: null,
      from: '2026-02-01T00:00:00.000Z',
      to: null,
      endedReason: null,
      fromMergedCar: false,
    },
    {
      regNo: 'RIX5000',
      regYear: 2019,
      from: '2025-01-01T00:00:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
      endedReason: 'plate_moved',
      fromMergedCar: false,
    },
  ],
  mergedCars: [],
  disputes: [],
  editedFields: [],
  jobs: JOBS,
  history: [],
};
const found = {
  query: 'LEA1234',
  items: [
    {
      carId: CAR,
      name: 'Toyota Corolla',
      year: 2018,
      chassisNo: null,
      currentRegNo: 'LEA1234',
      match: { kind: 'plate', regNo: 'LEA1234', current: true, from: null, to: null },
      mergedIntoId: null,
      jobs: 3,
      lastJobDate: '2026-04-10',
    },
    {
      carId: OTHER,
      name: 'Suzuki Mehran',
      year: null,
      chassisNo: null,
      currentRegNo: 'LEB9999',
      match: {
        kind: 'plate',
        regNo: 'LEA1234',
        current: false,
        from: '2020-01-01T00:00:00.000Z',
        to: '2026-02-01T00:00:00.000Z',
      },
      mergedIntoId: null,
      jobs: 1,
      lastJobDate: null,
    },
  ],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (path === `/v1/admin/cars/${CAR}`) return json(200, detail);
    if (path === '/v1/admin/cars') return json(200, found);
    return json(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('car search (admin/11)', () => {
  it('searches from the URL; shows the car with the plate now and the one that had it', async () => {
    const { router } = renderApp('/cars');
    fireEvent.change(screen.getByRole('textbox', { name: 'Plate or chassis number' }), {
      target: { value: ' lea-1234 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Search/ }));
    expect(router.state.location.search).toBe('?q=lea-1234');
    const list = within(await screen.findByRole('list', { name: 'Cars found' }));
    const call = fetchMock.mock.calls.find(([r]) => r.url.includes('/v1/admin/cars?'));
    expect(new URL(call![0].url).searchParams.get('q')).toBe('lea-1234');
    const [now, before] = list.getAllByRole('link');
    expect(now!.getAttribute('href')).toBe(`/cars/${CAR}`);
    expect(now!.textContent).toMatch(/Has plate LEA1234 now/);
    expect(before!.textContent).toMatch(/Had plate LEA1234 from .* to .*; now LEB9999/);
  });

  it('too short a search does not call the API', async () => {
    renderApp('/cars?q=le');
    expect(await screen.findByText('Type at least 3 letters or digits.')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([r]) => r.url.includes('/v1/admin/cars'))).toBe(false);
    expect(canSearch('LE-1')).toBe(true);
  });
});

describe('car detail (admin/11)', () => {
  it('shows plates and every job, marked; the report toggle keeps only report jobs', async () => {
    const { router } = renderApp(`/cars/${CAR}`, {
      status: 'signedIn',
      user: teamMember(['support']),
    });
    expect(
      await screen.findByRole('heading', { name: 'LEA1234 · Toyota Corolla 2018' }),
    ).toBeTruthy();
    const plates = within(screen.getByRole('list', { name: 'Plate history' }));
    expect(plates.getByText(/plate moved to another car/)).toBeTruthy();
    const jobs = () => within(screen.getByRole('list', { name: 'Jobs' })).getAllByRole('listitem');
    expect(jobs()).toHaveLength(3);
    expect(screen.getByText('Mileage drop')).toBeTruthy();
    expect(screen.getByText('Not in the report: rejected')).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: 'What the report would show' }));
    await waitFor(() => expect(jobs()).toHaveLength(1));
    expect(router.state.location.search).toBe('?report=1');
    expect(jobs()[0]!.textContent).toMatch(/In the report/);
  });

  it('"History" opens the audit log for this car, for super admins only (admin/20)', async () => {
    renderApp(`/cars/${CAR}`);
    const link = await screen.findByRole('link', { name: 'History' });
    expect(link.getAttribute('href')).toBe(`/audit?entity=car&entityId=${CAR}`);
    cleanup();
    renderApp(`/cars/${CAR}`, { status: 'signedIn', user: teamMember(['support']) });
    await screen.findByRole('heading', { name: 'LEA1234 · Toyota Corolla 2018' });
    expect(screen.queryByRole('link', { name: 'History' })).toBeNull();
  });

  it('the toggle follows inReport exactly, and every exclusion has a reason', () => {
    expect(visibleJobs(JOBS, true).map((j) => j.id)).toEqual([JOBS[0]!.id]);
    expect(visibleJobs(JOBS, false)).toHaveLength(3);
    expect(reportNote(job('d1', { inReport: false, excludedFromReports: true }))).toBe(
      'Excluded from reports',
    );
    expect(reportNote(job('d2', { inReport: false, status: 'submitted' }))).toMatch(/not approved/);
  });
});
