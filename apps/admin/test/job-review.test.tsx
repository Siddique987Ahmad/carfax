import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mileagePoints } from '@/lib/jobs';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '00000000-0000-4000-8000-0000000000e1';
const NEXT = '00000000-0000-4000-8000-0000000000e2';
const review = (over: Record<string, unknown> = {}) => ({
  id: ID,
  status: 'flagged',
  serviceDate: '2026-12-01',
  regNo: 'LEC777',
  odometerKm: 61000,
  odometerNotWorking: false,
  totalPkr: 3500,
  notes: null,
  excludedFromReports: false,
  loggedAt: '2026-12-01T09:00:00.000Z',
  syncedAt: '2026-12-01T09:05:00.000Z',
  createdBy: 'Mechanic',
  car: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Toyota Corolla', year: 2018 },
  garage: {
    id: '00000000-0000-4000-8000-0000000000a1',
    name: 'Review Motors',
    city: 'Lahore',
    status: 'active',
  },
  items: [
    {
      id: '00000000-0000-4000-8000-0000000000f1',
      workType: 'oil_change',
      description: null,
      partName: 'Shell 5W-30',
      partPricePkr: 3000,
      labourPricePkr: 500,
    },
  ],
  photos: [
    {
      id: '00000000-0000-4000-8000-0000000000p1'.replace('p', 'a'),
      kind: 'odometer',
      takenAt: '2026-12-01T09:00:00.000Z',
      ocrReading: 86100,
      location: { lat: 31.511, lng: 74.342 },
      distanceFromGarageKm: 0.1,
      exifTakenAt: null,
      state: 'ready',
      invalidReason: null,
      displayUrl: 'https://storage.test/x.display.jpg?sig',
      thumbUrl: 'https://storage.test/x.thumb.jpg?sig',
    },
  ],
  flags: [
    {
      id: '00000000-0000-4000-8000-0000000000b1',
      code: 'MILEAGE_DROP',
      description: 'The odometer reading is lower than an earlier visit',
      details: { previousKm: 84250, thisKm: 61000 },
      raisedAt: '2026-12-01T09:06:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
    },
  ],
  carTimeline: [
    {
      jobId: '00000000-0000-4000-8000-0000000000d1',
      serviceDate: '2026-10-01',
      odometerKm: 84250,
      status: 'approved',
      garage: 'Review Motors',
      isThisJob: false,
    },
    {
      jobId: ID,
      serviceDate: '2026-12-01',
      odometerKm: 61000,
      status: 'flagged',
      garage: 'Review Motors',
      isThisJob: true,
    },
  ],
  decisions: [],
  nextFlaggedJobId: NEXT,
  ...over,
});

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
const patches = () => fetchMock.mock.calls.map(([r]) => r).filter((r) => r.method === 'PATCH');
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method === 'PATCH')
      return json(200, { status: 'approved', resolvedFlags: 1, odometerCorrected: true });
    if (path === `/v1/admin/jobs/${ID}`) return json(200, review());
    if (path === `/v1/admin/jobs/${NEXT}`) return json(200, review({ id: NEXT, regNo: 'NEXT999' }));
    if (path.endsWith('/original'))
      return json(200, { url: 'https://storage.test/x.jpg?sig', expiresInSeconds: 300 });
    if (path === '/v1/admin/jobs/flagged/counts') return json(200, { total: 0, byCode: {} });
    return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('review a flagged job (admin/10)', () => {
  it('shows the flags, both readings, the photo, the mileage timeline and the work', async () => {
    renderApp(`/jobs/${ID}`);
    expect(await screen.findByRole('heading', { name: /LEC777/ })).toBeTruthy();
    expect(screen.getByText('The odometer reading is lower than an earlier visit')).toBeTruthy();
    expect(screen.getByText(/previous km: 84,250/)).toBeTruthy();
    expect(screen.getAllByText('61,000 km').length).toBeGreaterThan(0);
    expect(screen.getByText('86,100 km')).toBeTruthy();
    expect(screen.getByAltText('odometer photo').getAttribute('src')).toBe(
      'https://storage.test/x.display.jpg?sig',
    );
    expect(screen.getByRole('img', { name: 'Mileage over 2 visits' })).toBeTruthy();
    expect(screen.getByText(/Shell 5W-30/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review Motors' }).getAttribute('href')).toBe(
      '/garages/00000000-0000-4000-8000-0000000000a1',
    );
  });

  it('a note is required; "Use the photo’s reading" fills the correction; Approve and next moves on', async () => {
    const { router } = renderApp(`/jobs/${ID}`);
    const bar = within(await screen.findByRole('region', { name: 'Decision' }));
    const next = bar.getByRole('button', { name: 'Approve and next' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.change(bar.getByLabelText(/Note/), {
      target: { value: 'Typo, the photo shows 86,100' },
    });
    fireEvent.click(bar.getByRole('button', { name: /Use the photo’s reading/ }));
    expect((bar.getByLabelText(/Corrected reading/) as HTMLInputElement).value).toBe('86100');
    fireEvent.click(next);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/jobs/${NEXT}`));
    expect(await patches()[0]!.clone().json()).toEqual({
      decision: 'approve',
      note: 'Typo, the photo shows 86,100',
      correctedOdometerKm: 86100,
    });
    expect(await screen.findByRole('heading', { name: /NEXT999/ })).toBeTruthy();
    // A fresh bar for the next job.
    const nextBar = within(screen.getByRole('region', { name: 'Decision' }));
    expect((nextBar.getByLabelText(/Note/) as HTMLTextAreaElement).value).toBe('');
  });

  it('reject sends no correction', async () => {
    renderApp(`/jobs/${ID}`);
    const bar = within(await screen.findByRole('region', { name: 'Decision' }));
    fireEvent.change(bar.getByLabelText(/Note/), { target: { value: 'Impossible reading' } });
    fireEvent.change(bar.getByLabelText(/Corrected reading/), { target: { value: '99' } });
    fireEvent.click(bar.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(await patches()[0]!.clone().json()).toEqual({
      decision: 'reject',
      note: 'Impossible reading',
    });
  });

  it('support sees the evidence but no decision bar; a decided job has none either', async () => {
    renderApp(`/jobs/${ID}`, { status: 'signedIn', user: teamMember(['support']) });
    await screen.findByRole('heading', { name: /LEC777/ });
    expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull();
    cleanup();
    fetchMock.mockImplementation(async () => json(200, review({ status: 'approved' })));
    renderApp(`/jobs/${ID}`);
    await screen.findByRole('heading', { name: /LEC777/ });
    expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull();
  });

  it('a photo that is not readable says so instead of a broken image', async () => {
    fetchMock.mockImplementation(async () =>
      json(
        200,
        review({
          photos: [
            {
              ...review().photos[0],
              state: 'invalid',
              invalidReason: 'not_jpeg',
              displayUrl: null,
              thumbUrl: null,
            },
          ],
        }),
      ),
    );
    renderApp(`/jobs/${ID}`);
    expect(await screen.findByText('The file isn’t a readable photo.')).toBeTruthy();
    expect(screen.queryByAltText('odometer photo')).toBeNull();
  });
});

describe('mileagePoints', () => {
  it('places later dates to the right and higher readings higher', () => {
    const [a, b] = mileagePoints(
      [
        {
          jobId: 'a',
          serviceDate: '2026-01-01',
          odometerKm: 80000,
          status: 'approved',
          garage: 'G',
          isThisJob: false,
        },
        {
          jobId: 'b',
          serviceDate: '2026-06-01',
          odometerKm: 40000,
          status: 'flagged',
          garage: 'G',
          isThisJob: true,
        },
        {
          jobId: 'c',
          serviceDate: '2026-07-01',
          odometerKm: null,
          status: 'approved',
          garage: 'G',
          isThisJob: false,
        },
      ],
      600,
      180,
    );
    expect(b!.x).toBeGreaterThan(a!.x);
    expect(b!.y).toBeGreaterThan(a!.y);
  });
});
