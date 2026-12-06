import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditDiff, entityLink } from '@/lib/audit';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CAR = '00000000-0000-4000-8000-0000000000a1';
const OPS = '00000000-0000-4000-8000-0000000000f1';
const entry = {
  id: 41,
  action: 'car.edit',
  entity: 'car',
  entityId: CAR,
  note: 'Owner showed the registration book',
  before: { make: 'Toyota', year: 2018 },
  after: { make: 'Honda', year: 2018 },
  at: '2026-12-05T10:00:00.000Z',
  actor: { id: OPS, name: 'Opsy', phone: '+923000000002' },
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (path === '/v1/admin/audit/filters')
      return json(200, {
        actions: ['car.edit', 'garage.approve'],
        entities: ['car', 'garage'],
        actors: [{ id: OPS, name: 'Opsy', phone: '+923000000002' }],
      });
    if (path === '/v1/admin/audit')
      return json(200, { items: [entry], total: 1, page: 1, pageSize: 50 });
    return json(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const lastQuery = () =>
  new URL(
    fetchMock.mock.calls.filter(([r]) => new URL(r.url).pathname === '/v1/admin/audit').at(-1)![0]
      .url,
  ).searchParams;

describe('audit log viewer (admin/20)', () => {
  it('lists entries; opening one shows the changed fields highlighted and links the record', async () => {
    renderApp('/audit');
    const list = within(await screen.findByRole('list', { name: 'Audit entries' }));
    fireEvent.click(list.getByRole('button', { name: /car\.edit/ }));
    const table = within(list.getByRole('table', { name: 'Changes' }));
    const rows = table.getAllByRole('row').slice(1);
    expect(rows.map((r) => [r.textContent, r.getAttribute('data-changed')])).toEqual([
      ['makeToyotaHonda', 'true'],
      ['year20182018', 'false'],
    ]);
    expect(list.getByRole('link', { name: CAR }).getAttribute('href')).toBe(`/cars/${CAR}`);
  });

  it('filters go to the API and the URL', async () => {
    const { router } = renderApp(`/audit?entity=car&entityId=${CAR}`);
    await screen.findByRole('list', { name: 'Audit entries' });
    expect(lastQuery().get('entity_id')).toBe(CAR);
    await screen.findByRole('option', { name: 'Opsy' });
    fireEvent.change(screen.getByLabelText('Who'), { target: { value: OPS } });
    await waitFor(() => expect(lastQuery().get('actor')).toBe(OPS));
    expect(router.state.location.search).toContain(`actor=${OPS}`);
  });

  it('ops can’t open it', () => {
    renderApp('/audit', { status: 'signedIn', user: teamMember(['ops']) });
    expect(screen.getByText('Not allowed')).toBeTruthy();
  });
});

describe('auditDiff', () => {
  it('lists every field of either side and marks changes', () => {
    expect(auditDiff({ a: 1, b: null }, { a: 1, c: 'x' })).toEqual([
      { field: 'a', before: '1', after: '1', changed: false },
      { field: 'b', before: '—', after: '', changed: true },
      { field: 'c', before: '', after: 'x', changed: true },
    ]);
    expect(auditDiff(null, null)).toEqual([]);
    expect(entityLink('user', CAR)).toBeNull();
  });
});
