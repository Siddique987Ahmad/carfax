import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CarDetail, CarJob } from '@/lib/cars';
import { combinedTimeline, dropsAfterMerge } from '@/lib/merges';
import { renderApp } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const KEEP = '00000000-0000-4000-8000-0000000000a1';
const GONE = '00000000-0000-4000-8000-0000000000a2';
const G = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Pin Motors', city: 'Lahore' };
const job = (n: string, carId: string, date: string, km: number): CarJob => ({
  id: `00000000-0000-4000-8000-0000000000${n}`,
  carId,
  serviceDate: date,
  regNo: null,
  odometerKm: km,
  status: 'approved',
  excludedFromReports: false,
  inReport: true,
  garage: G,
  workTypes: [],
  openFlags: [],
  editedFields: [],
});
const car = (
  id: string,
  plate: string,
  jobs: CarJob[],
  over: Partial<CarDetail> = {},
): CarDetail => ({
  id,
  name: 'Toyota Corolla',
  make: 'Toyota',
  model: 'Corolla',
  year: 2018,
  chassisNo: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  editedFields: [],
  mergedInto: null,
  registrations: [
    {
      regNo: plate,
      regYear: null,
      from: '2025-01-01T00:00:00.000Z',
      to: null,
      endedReason: null,
      fromMergedCar: false,
    },
  ],
  mergedCars: [],
  disputes: [],
  jobs,
  history: [],
  ...over,
});
const keep = car(KEEP, 'LEA7001', [
  job('c1', KEEP, '2026-01-01', 10_000),
  job('c2', KEEP, '2026-05-01', 30_000),
]);
const gone = car(GONE, 'LEA7OO1', [job('c3', GONE, '2026-03-01', 20_000)]);
const merged = {
  ...keep,
  history: [
    {
      id: 42,
      undoable: true,
      action: 'car.merge',
      entity: 'car' as const,
      entityId: KEEP,
      note: 'Same car',
      before: null,
      after: null,
      at: '2026-12-01T10:00:00.000Z',
      by: 'Merger',
    },
  ],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let bodies: { path: string; body: unknown }[] = [];
let keepBody: CarDetail = keep;
beforeEach(() => {
  bodies = [];
  keepBody = keep;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method === 'POST') bodies.push({ path, body: await r.json() });
    if (path === '/v1/admin/cars/merge')
      return json(200, {
        auditId: 42,
        keepId: KEEP,
        mergeId: GONE,
        moved: { jobs: 1, reportOrders: 0 },
      });
    if (path === '/v1/admin/cars/merge/42/undo') return json(200, { keepId: KEEP, mergeId: GONE });
    if (path === '/v1/admin/cars/duplicates/dismiss') return new Response(null, { status: 204 });
    if (path === '/v1/admin/cars/duplicates')
      return json(200, {
        items: [
          {
            reason: 'plate_one_character_apart',
            a: {
              id: GONE,
              name: 'Toyota Corolla',
              year: 2018,
              regNo: 'LEA7OO1',
              chassisNo: null,
              jobs: 1,
            },
            b: {
              id: KEEP,
              name: 'Toyota Corolla',
              year: 2018,
              regNo: 'LEA7001',
              chassisNo: null,
              jobs: 2,
            },
          },
        ],
      });
    if (path === `/v1/admin/cars/${KEEP}`) return json(200, keepBody);
    if (path === `/v1/admin/cars/${GONE}`) return json(200, gone);
    return json(200, { total: 0, byCode: {}, items: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('merging (admin/13)', () => {
  it('previews both cars and the combined mileage, then merges with a note', async () => {
    const { router } = renderApp(`/cars/merge?keep=${KEEP}&merge=${GONE}`);
    expect((await screen.findByLabelText('Keep')).textContent).toMatch(/LEA7001/);
    expect(screen.getByLabelText('Merge into it').textContent).toMatch(/LEA7OO1/);
    expect(screen.getByRole('img', { name: 'Mileage over 3 visits' })).toBeTruthy();
    const merge = screen.getByRole('button', { name: 'Merge' }) as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/same car/), { target: { value: 'Plate typed twice' } });
    fireEvent.click(merge);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/cars/${KEEP}`));
    expect(bodies[0]).toEqual({
      path: '/v1/admin/cars/merge',
      body: { keepId: KEEP, mergeId: GONE, note: 'Plate typed twice' },
    });
  });

  it('swap changes which car is kept', async () => {
    const { router } = renderApp(`/cars/merge?keep=${KEEP}&merge=${GONE}`);
    fireEvent.click(await screen.findByRole('button', { name: /Swap/ }));
    expect(router.state.location.search).toBe(`?keep=${GONE}&merge=${KEEP}`);
  });

  it('different chassis numbers can’t be merged', async () => {
    keepBody = { ...keep, chassisNo: 'AAA1111111' };
    const goneWithChassis = { ...gone, chassisNo: 'BBB2222222' };
    fetchMock.mockImplementationOnce(async () => json(200, keepBody));
    fetchMock.mockImplementationOnce(async () => json(200, goneWithChassis));
    renderApp(`/cars/merge?keep=${KEEP}&merge=${GONE}`);
    expect(await screen.findByText(/different chassis numbers/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull();
  });

  it('suggestions link to the preview, keeping the car with more jobs', async () => {
    renderApp('/cars/duplicates');
    const list = within(await screen.findByRole('list', { name: 'Possible duplicates' }));
    expect(list.getByRole('link', { name: 'Compare and merge' }).getAttribute('href')).toBe(
      `/cars/merge?keep=${KEEP}&merge=${GONE}`,
    );
    fireEvent.click(list.getByRole('button', { name: 'Not the same car' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Different owners' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() =>
      expect(bodies[0]).toEqual({
        path: '/v1/admin/cars/duplicates/dismiss',
        body: { carId: GONE, otherCarId: KEEP, note: 'Different owners' },
      }),
    );
  });

  it('a merge in the history can be undone, with a reason', async () => {
    keepBody = merged;
    renderApp(`/cars/${KEEP}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo merge' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Different cars' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Undo merge' }));
    await waitFor(() =>
      expect(bodies[0]).toEqual({
        path: '/v1/admin/cars/merge/42/undo',
        body: { note: 'Different cars' },
      }),
    );
  });

  it('the combined timeline is in date order and counts the drops a merge creates', () => {
    const t = combinedTimeline(keep, gone);
    expect(t.map((x) => [x.serviceDate, x.isThisJob])).toEqual([
      ['2026-01-01', false],
      ['2026-03-01', true],
      ['2026-05-01', false],
    ]);
    expect(dropsAfterMerge(t)).toBe(0);
    const bad = car(GONE, 'X1', [job('c4', GONE, '2026-06-01', 5_000)]);
    expect(dropsAfterMerge(combinedTimeline(keep, bad))).toBe(1);
  });
});
