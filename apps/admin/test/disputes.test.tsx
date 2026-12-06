import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '00000000-0000-4000-8000-0000000000d9';
const CAR = '00000000-0000-4000-8000-0000000000a1';
const JOB = '00000000-0000-4000-8000-0000000000c1';
const row = {
  id: ID,
  status: 'open',
  message: 'I never went to this garage',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  resolvedAt: null,
  car: { id: CAR, name: 'Toyota Corolla', regNo: 'LEA1234' },
  job: { id: JOB, serviceDate: '2026-11-20', garage: 'Pin Motors' },
};
const dispute = (over: Record<string, unknown> = {}) => ({
  id: ID,
  status: 'open',
  message: row.message,
  carId: CAR,
  jobId: JOB,
  createdAt: row.createdAt,
  owner: { name: 'Sara', phone: '+923001112233' },
  resolution: null,
  corrections: [],
  messages: [],
  ...over,
});
const car = {
  id: CAR,
  name: 'Toyota Corolla',
  make: 'Toyota',
  model: 'Corolla',
  year: 2018,
  chassisNo: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  mergedInto: null,
  registrations: [
    {
      regNo: 'LEA1234',
      regYear: null,
      from: '2025-01-01T00:00:00.000Z',
      to: null,
      endedReason: null,
      fromMergedCar: false,
    },
  ],
  mergedCars: [],
  disputes: [{ id: ID, jobId: JOB, status: 'open', createdAt: row.createdAt }],
  editedFields: [],
  jobs: [
    {
      id: JOB,
      carId: CAR,
      serviceDate: '2026-11-20',
      regNo: 'LEA1234',
      odometerKm: 90_000,
      status: 'approved',
      excludedFromReports: false,
      inReport: true,
      garage: { id: '00000000-0000-4000-8000-0000000000b1', name: 'Pin Motors', city: 'Lahore' },
      workTypes: ['oil_change'],
      openFlags: [],
      editedFields: [],
    },
  ],
  history: [],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let current = dispute();
let posted: unknown[] = [];
beforeEach(() => {
  current = dispute();
  posted = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method === 'POST') {
      posted.push(await r.clone().json());
      return json(200, { id: ID, status: 'rejected' });
    }
    if (path === '/v1/admin/disputes')
      return json(200, { items: [row], total: 1, page: 1, pageSize: 25 });
    if (path === `/v1/admin/disputes/${ID}`) return json(200, current);
    if (path === `/v1/admin/cars/${CAR}`) return json(200, car);
    return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('owner disputes (admin/19)', () => {
  it('the queue lists open disputes with how long they waited, and a badge in the menu', async () => {
    const { router } = renderApp('/disputes');
    const list = within(await screen.findByRole('list', { name: 'Disputes' }));
    expect(list.getByText(/visit of 2026-11-20 at Pin Motors/)).toBeTruthy();
    expect(list.getByText('waiting 3 days')).toBeTruthy();
    const menu = within(screen.getByRole('navigation', { name: 'Main' }));
    await waitFor(() => expect(menu.getByLabelText('1 waiting')).toBeTruthy());
    fireEvent.click(list.getByText(/I never went/));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/disputes/${ID}`));
  });

  it('"Mark fixed" waits for a correction; reject sends the reason', async () => {
    renderApp(`/disputes/${ID}`);
    expect(await screen.findByText(/None yet/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Mark fixed' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((await screen.findAllByRole('button', { name: /Edit/ })).length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Reason/ }), {
      target: { value: 'The garage has your signed bill' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(posted).toEqual([{ outcome: 'rejected', note: 'The garage has your signed bill' }]),
    );
  });

  it('with a correction made, "Mark fixed" is on and lists it', async () => {
    current = dispute({
      corrections: [
        {
          auditId: 7,
          action: 'job.correct',
          note: 'Typo',
          at: '2026-12-05T10:00:00.000Z',
          by: 'Ops',
        },
      ],
    });
    renderApp(`/disputes/${ID}`);
    const corrections = within(await screen.findByRole('list', { name: 'Corrections' }));
    expect(corrections.getByText('Job corrected')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Mark fixed' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('the car page links to the open dispute', async () => {
    renderApp(`/cars/${CAR}`);
    const link = await screen.findByRole('link', { name: '1 open owner dispute' });
    expect(link.getAttribute('href')).toBe(`/disputes/${ID}`);
  });
});
