import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ID = '0b2c3d4e-0000-4000-8000-0000000000a1';
const CAR = '00000000-0000-4000-8000-0000000000c1';
const car = { id: CAR, name: 'Toyota Corolla', year: 2018, regNo: 'LEA1234' };
const row = {
  id: ID,
  status: 'delivered',
  stage: 'delivered',
  pricePkr: 1500,
  buyerPhone: '+923001234567',
  createdAt: '2026-12-01T10:00:00.000Z',
  car,
};
const detail = (over: Record<string, unknown> = {}) => ({
  ...row,
  locale: 'en',
  verifyCode: 'AB23CD45',
  pdfError: null,
  builtAt: '2026-12-01T10:01:00.000Z',
  refund: null,
  messages: [
    {
      id: '00000000-0000-4000-8000-0000000000d1',
      status: 'delivered',
      channel: 'whatsapp',
      createdAt: '2026-12-01T10:02:00.000Z',
      statusAt: '2026-12-01T10:03:00.000Z',
      errorCode: null,
    },
  ],
  audit: [],
  paymentsLive: false,
  payments: [],
  callbacks: [],
  ...over,
});

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let bodies: { path: string; body: unknown }[] = [];
beforeEach(() => {
  bodies = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method === 'POST') {
      bodies.push({
        path,
        body: await r
          .clone()
          .text()
          .then((t) => (t ? JSON.parse(t) : null)),
      });
      if (path.endsWith('/resend')) return json(200, { step: 'message' });
      if (path.endsWith('/refund'))
        return json(200, {
          id: ID,
          status: 'refunded',
          refund: { at: new Date().toISOString(), ref: 'JC-1', reason: 'x' },
        });
    }
    if (path === '/v1/admin/orders')
      return json(200, { items: [row], total: 1, page: 1, pageSize: 25 });
    if (path === `/v1/admin/orders/${ID}`) return json(200, detail());
    return json(404, { error: { code: 'NOT_FOUND', message: 'x' } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('orders (admin/17)', () => {
  it('a search goes to the API and the URL; a row opens the order', async () => {
    const { router } = renderApp('/orders');
    fireEvent.change(await screen.findByLabelText('Order ID, phone or plate'), {
      target: { value: '0300 1234567' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Search/ }));
    await waitFor(() => expect(router.state.location.search).toContain('q=0300'));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([r]) => new URL(r.url).searchParams.get('q') === '0300 1234567'),
      ).toBe(true),
    );
    fireEvent.click((await screen.findAllByText(/LEA1234 · Toyota Corolla/))[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${ID}`));
  });

  it('the detail shows a timeline and resends', async () => {
    renderApp(`/orders/${ID}`);
    const timeline = within(await screen.findByRole('list', { name: 'Timeline' }));
    expect(timeline.getByText('Ordered (Rs 1,500)')).toBeTruthy();
    expect(timeline.getByText('Link message delivered on WhatsApp')).toBeTruthy();
    expect(screen.getByText(/Payments aren’t live yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Resend report/ }));
    await waitFor(() =>
      expect(bodies.map((b) => b.path)).toContain(`/v1/admin/orders/${ID}/resend`),
    );
  });

  it('a refund needs a reference and a reason', async () => {
    renderApp(`/orders/${ID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Refund reference'), { target: { value: 'JC-1' } });
    fireEvent.change(dialog.getByRole('textbox', { name: /Why/ }), {
      target: { value: 'Paid twice' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Record refund' }));
    await waitFor(() =>
      expect(bodies.find((b) => b.path.endsWith('/refund'))?.body).toEqual({
        reason: 'Paid twice',
        reference: 'JC-1',
      }),
    );
  });

  it('support sees no refund button; a free or refunded order none either', async () => {
    renderApp(`/orders/${ID}`, { status: 'signedIn', user: teamMember(['support']) });
    await screen.findByRole('list', { name: 'Timeline' });
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
    expect(screen.getByRole('button', { name: /Resend report/ })).toBeTruthy();
    cleanup();
    fetchMock.mockImplementation(async () =>
      json(
        200,
        detail({
          status: 'refunded',
          stage: 'refunded',
          refund: { at: '2026-12-02T10:00:00.000Z', ref: 'JC-9', reason: 'Wrong car' },
        }),
      ),
    );
    renderApp(`/orders/${ID}`);
    expect(await screen.findByText(/JC-9/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Resend report/ })).toBeNull();
  });
});
