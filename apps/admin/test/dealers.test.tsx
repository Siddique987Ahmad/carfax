import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '00000000-0000-4000-8000-0000000000e1';
const account = {
  id: ID,
  businessName: 'Bilal Auto Deals',
  contactName: 'Bilal',
  phone: '+923001234567',
  planName: 'Dealer 20',
  monthlyCredits: 20,
  pricePkr: 15000,
  verifiedBadge: true,
  status: 'active',
  balance: 17,
  usedThisMonth: 3,
  createdAt: '2026-11-01T10:00:00.000Z',
};
const detail = {
  ...account,
  ledger: [
    {
      id: '00000000-0000-4000-8000-0000000000f1',
      change: 20,
      reason: 'monthly',
      period: '2026-12',
      orderId: null,
      regNo: null,
      note: 'Plan credits',
      by: null,
      at: '2026-12-01T00:10:00.000Z',
    },
    {
      id: '00000000-0000-4000-8000-0000000000f2',
      change: -1,
      reason: 'use',
      period: null,
      orderId: '00000000-0000-4000-8000-0000000000a1',
      regNo: 'LEA1234',
      note: null,
      by: null,
      at: '2026-12-02T10:00:00.000Z',
    },
  ],
  months: [{ month: '2026-12', added: 20, used: 3, expired: 0 }],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let sent: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => {
  sent = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method !== 'GET') {
      sent.push({ method: r.method, path, body: await r.clone().json() });
      return json(r.method === 'POST' && path === '/v1/admin/dealers' ? 201 : 200, {
        id: ID,
        balance: 22,
      });
    }
    if (path === '/v1/admin/dealers') return json(200, { period: '2026-12', items: [account] });
    if (path === `/v1/admin/dealers/${ID}`) return json(200, detail);
    return json(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('dealers (admin/18)', () => {
  it('lists dealers with balance and use, and adds one', async () => {
    renderApp('/dealers');
    const list = within(await screen.findByRole('list', { name: 'Dealers' }));
    expect(list.getByText('17 left · 3 used this month')).toBeTruthy();
    expect(list.getByLabelText('Verified badge')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Add dealer/ }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Mobile number'), { target: { value: '0300 7654321' } });
    fireEvent.change(dialog.getByLabelText('Contact name'), { target: { value: 'Asad' } });
    fireEvent.change(dialog.getByLabelText('Business name'), { target: { value: 'Asad Motors' } });
    fireEvent.change(dialog.getByLabelText('Plan name'), { target: { value: 'Dealer 50' } });
    fireEvent.change(dialog.getByLabelText('Reports a month'), { target: { value: '50' } });
    fireEvent.change(dialog.getByLabelText('Price a month (Rs)'), { target: { value: '30000' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add dealer' }));
    await waitFor(() =>
      expect(sent[0]).toMatchObject({
        method: 'POST',
        body: {
          phone: '0300 7654321',
          name: 'Asad',
          businessName: 'Asad Motors',
          planName: 'Dealer 50',
          monthlyCredits: 50,
          pricePkr: 30000,
          verifiedBadge: false,
        },
      }),
    );
  });

  it('the detail shows the ledger, and a grant needs a reason', async () => {
    renderApp(`/dealers/${ID}`);
    const history = within(await screen.findByRole('list', { name: 'Credit history' }));
    expect(history.getByText('+20')).toBeTruthy();
    expect(history.getByRole('link', { name: 'LEA1234' })).toBeTruthy();
    expect(screen.getByText('Credits left').previousSibling?.textContent).toBe('17');

    fireEvent.click(screen.getByRole('button', { name: 'Grant credits' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Credits'), { target: { value: '5' } });
    const grant = dialog.getByRole('button', { name: 'Grant' }) as HTMLButtonElement;
    expect(grant.disabled).toBe(true);
    fireEvent.change(dialog.getByRole('textbox', { name: /Why/ }), {
      target: { value: 'Broken report last week' },
    });
    fireEvent.click(grant);
    await waitFor(() =>
      expect(sent.find((s) => s.path.endsWith('/credits'))?.body).toEqual({
        credits: 5,
        reason: 'Broken report last week',
      }),
    );
  });

  it('ops can’t open dealers', () => {
    renderApp('/dealers', { status: 'signedIn', user: teamMember(['ops']) });
    expect(screen.getByText('Not allowed')).toBeTruthy();
  });
});
