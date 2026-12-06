import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carChanges } from '@/lib/cars';
import { describeProposal } from '@/lib/corrections';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CAR = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const JOB = '00000000-0000-4000-8000-0000000000c1';
const REQ = '00000000-0000-4000-8000-0000000000e1';
const G = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Pin Motors', city: 'Lahore' };

const car = {
  id: CAR,
  name: 'Toyota Corolla',
  make: 'Toyota',
  model: 'Corolla',
  year: 2018,
  chassisNo: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  editedFields: ['regNo'],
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
  ],
  mergedCars: [],
  disputes: [],
  jobs: [
    {
      id: JOB,
      carId: CAR,
      serviceDate: '2026-11-01',
      regNo: 'LEA1234',
      odometerKm: 61_000,
      status: 'approved',
      excludedFromReports: false,
      inReport: true,
      garage: G,
      workTypes: ['oil_change'],
      openFlags: [],
      editedFields: ['odometerKm'],
    },
  ],
  history: [
    {
      action: 'job.correct',
      entity: 'job',
      entityId: JOB,
      note: 'Photo shows 86,100',
      before: { odometerKm: 61_000 },
      after: { odometerKm: 86_100 },
      at: '2026-12-01T10:00:00.000Z',
      by: 'Fixer',
    },
  ],
};
const review = {
  id: JOB,
  odometerKm: 61_000,
  odometerNotWorking: false,
  serviceDate: '2026-11-01',
  items: [
    {
      id: '00000000-0000-4000-8000-0000000000f1',
      workType: 'oil_change',
      description: null,
      partName: null,
      partPricePkr: null,
      labourPricePkr: 500,
    },
  ],
  photos: [],
};
const requests = {
  total: 1,
  items: [
    {
      id: REQ,
      message: 'Typed 40,000 but it was 48,000',
      proposed: { odometerKm: 48_000 },
      status: 'open',
      decisionNote: null,
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      decidedAt: null,
      requestedBy: 'Ali',
      decidedBy: null,
      garage: G,
      job: {
        id: JOB,
        carId: CAR,
        serviceDate: '2026-11-02',
        regNo: 'LEA1234',
        odometerKm: 40_000,
        status: 'approved',
        workTypes: ['oil_change'],
      },
    },
  ],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let carPatch: () => Response = () => json(200, { changed: [] });
let bodies: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => {
  fetchMock.mockReset();
  carPatch = () => json(200, { changed: ['regNo'] });
  bodies = [];
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method !== 'GET') bodies.push({ method: r.method, path, body: await r.json() });
    if (path === `/v1/admin/cars/${CAR}` && r.method === 'PATCH') return carPatch();
    if (path === `/v1/admin/cars/${CAR}`) return json(200, car);
    if (path === `/v1/admin/jobs/${JOB}/fields`) return json(200, { changed: ['odometerKm'] });
    if (path === `/v1/admin/jobs/${JOB}`) return json(200, review);
    if (path === '/v1/admin/correction-requests') return json(200, requests);
    if (path.startsWith('/v1/admin/correction-requests/'))
      return json(200, { status: path.endsWith('approve') ? 'approved' : 'rejected', changed: [] });
    return json(200, { total: 0, byCode: {}, items: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const sent = (method: string, end: string) =>
  bodies.filter((b) => b.method === method && b.path.endsWith(end)).map((b) => b.body);

describe('correcting a car (admin/12)', () => {
  it('sends only the changed fields with the note; history and markers show', async () => {
    renderApp(`/cars/${CAR}`);
    await screen.findByRole('heading', { name: /LEA1234/ });
    expect(screen.getByText('Changed by ops: Plate')).toBeTruthy();
    expect(screen.getByText('Changed by ops: Reading')).toBeTruthy();
    const history = within(screen.getByRole('list', { name: 'Change history' }));
    expect(history.getByText('Job corrected')).toBeTruthy();
    expect(history.getByText(/Reading:/).textContent).toMatch(/61,000 km → 86,100 km/);
    expect(history.getByText('“Photo shows 86,100”')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Edit car/ }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Plate'), { target: { value: 'lea-1235' } });
    const save = dialog.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // no note yet
    fireEvent.change(dialog.getByLabelText(/Why/), { target: { value: 'Misread plate' } });
    fireEvent.click(save);
    await waitFor(() => expect(sent('PATCH', CAR)).toHaveLength(1));
    expect(sent('PATCH', CAR)[0]).toEqual({
      note: 'Misread plate',
      regNo: 'lea-1235',
    });
  });

  it('a plate another car has links to that car to merge', async () => {
    carPatch = () =>
      json(409, {
        error: { code: 'MERGE_INSTEAD', message: 'merge', details: { carId: OTHER } },
      });
    renderApp(`/cars/${CAR}`);
    fireEvent.click(await screen.findByRole('button', { name: /Edit car/ }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Plate'), { target: { value: 'RIX5000' } });
    fireEvent.change(dialog.getByLabelText(/Why/), { target: { value: 'Same car twice' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    const link = await dialog.findByRole('link', { name: 'Compare and merge the two' });
    expect(link.getAttribute('href')).toBe(`/cars/merge?keep=${OTHER}&merge=${CAR}`);
  });

  it('support sees the history but no edit buttons', async () => {
    renderApp(`/cars/${CAR}`, { status: 'signedIn', user: teamMember(['support']) });
    await screen.findByRole('list', { name: 'Change history' });
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Merge with/ })).toBeNull();
  });
});

describe('correcting a job (admin/12)', () => {
  it('loads the job, and sends only the new reading with the note', async () => {
    renderApp(`/cars/${CAR}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit job of 2026-11-01' }));
    const dialog = within(await screen.findByRole('dialog'));
    const km = (await dialog.findByLabelText('Odometer reading (km)')) as HTMLInputElement;
    await waitFor(() => expect(km.value).toBe('61000'));
    fireEvent.change(km, { target: { value: '86,100' } });
    fireEvent.change(dialog.getByLabelText(/Note/), { target: { value: 'Photo shows it' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PATCH', '/fields')).toHaveLength(1));
    expect(sent('PATCH', '/fields')[0]).toEqual({
      note: 'Photo shows it',
      odometerKm: 86_100,
    });
  });
});

describe('garage correction requests (admin/12)', () => {
  it('lists what the garage asked for; approve applies it, decline needs a reason', async () => {
    renderApp('/jobs/corrections');
    const list = within(await screen.findByRole('list', { name: 'Correction requests' }));
    expect(list.getByText('“Typed 40,000 but it was 48,000”')).toBeTruthy();
    expect(list.getByText('Reading → 48,000 km')).toBeTruthy();

    fireEvent.click(list.getByRole('button', { name: 'Approve' }));
    let dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sent('POST', `${REQ}/approve`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(list.getByRole('button', { name: 'Decline' }));
    dialog = within(await screen.findByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Decline' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Photo shows 40,000' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(sent('POST', `${REQ}/reject`)).toHaveLength(1));
    expect(sent('POST', `${REQ}/reject`)[0]).toEqual({
      note: 'Photo shows 40,000',
    });
  });

  it('the menu shows how many are open', async () => {
    renderApp('/jobs/corrections');
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(await nav.findByLabelText('1 waiting')).toBeTruthy();
  });
});

describe('helpers', () => {
  it('carChanges keeps only real changes, comparing plates normalised', () => {
    const base = {
      make: 'Toyota',
      model: 'Corolla',
      year: 2018,
      chassisNo: null,
      regNo: 'LEA1234',
    };
    const form = {
      make: 'Toyota',
      model: 'Corolla',
      year: '2018',
      chassisNo: '',
      regNo: 'lea-1234',
    };
    expect(carChanges(base, form)).toEqual({});
    expect(carChanges(base, { ...form, year: '', model: ' Corolla Altis ' })).toEqual({
      year: null,
      model: 'Corolla Altis',
    });
  });

  it('describeProposal puts a proposal in words', () => {
    expect(describeProposal({ odometerNotWorking: true, serviceDate: '2026-11-01' })).toBe(
      'Reading → not working; Date → 2026-11-01',
    );
    expect(describeProposal(null)).toMatch(/No values proposed/);
  });
});
