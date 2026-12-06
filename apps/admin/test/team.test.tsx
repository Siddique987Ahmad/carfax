import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const me = teamMember(['admin']);
const OPS = '00000000-0000-4000-8000-0000000000a2';
const member = (over: Record<string, unknown>) => ({
  name: 'Someone',
  phone: '+923001112299',
  role: 'ops',
  isActive: true,
  secondFactor: true,
  lastLoginAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-11-01T10:00:00.000Z',
  ...over,
});
const team = {
  items: [
    member({ id: me.id, name: me.name, phone: me.phone, role: 'admin' }),
    member({ id: OPS, name: 'Sana Ops', secondFactor: false, lastLoginAt: null }),
  ],
};

const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
let bodies: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => {
  bodies = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (r.method !== 'GET') {
      bodies.push({ method: r.method, path, body: await r.json() });
      if (path.endsWith('/2fa/reset')) return new Response(null, { status: 204 });
      if (r.method === 'POST')
        return json(201, {
          id: '00000000-0000-4000-8000-0000000000a9',
          phone: '+923211234567',
          role: 'support',
        });
      return json(200, { id: OPS, role: 'support', isActive: false });
    }
    if (path === '/v1/admin/team') return json(200, team);
    return json(200, { total: 0, byCode: {}, items: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const row = async (name: RegExp) =>
  within((await screen.findAllByRole('listitem')).find((li) => name.test(li.textContent ?? ''))!);

describe('team (admin/14)', () => {
  it('lists members with role, last sign-in and authenticator state', async () => {
    renderApp('/team', { status: 'signedIn', user: me });
    const sana = await row(/Sana Ops/);
    expect(sana.getByText(/· Ops/)).toBeTruthy();
    expect(sana.getByText(/Last sign-in: Never/)).toBeTruthy();
    expect(sana.getByText('Authenticator not set up yet')).toBeTruthy();
    // You can't deactivate yourself; the last super admin is you here.
    const mine = await row(/\(you\)/);
    expect(mine.queryByRole('button', { name: 'Deactivate' })).toBeNull();
  });

  it('adds a member by phone, name and role', async () => {
    renderApp('/team', { status: 'signedIn', user: me });
    fireEvent.click(await screen.findByRole('button', { name: /Add member/ }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Mobile number'), { target: { value: '0321 1234567' } });
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Bilal' } });
    fireEvent.change(dialog.getByLabelText('Role'), { target: { value: 'support' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(bodies[0]).toEqual({
        method: 'POST',
        path: '/v1/admin/team',
        body: { phone: '0321 1234567', name: 'Bilal', role: 'support' },
      }),
    );
  });

  it('changes a role and deactivates, each with a reason', async () => {
    renderApp('/team', { status: 'signedIn', user: me });
    const sana = await row(/Sana Ops/);
    fireEvent.click(sana.getByRole('button', { name: 'Change role' }));
    let dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Role'), { target: { value: 'support' } });
    fireEvent.change(dialog.getByLabelText(/Why/), { target: { value: 'Moved desks' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Change role' }));
    await waitFor(() =>
      expect(bodies[0]).toEqual({
        method: 'PATCH',
        path: `/v1/admin/team/${OPS}`,
        body: { role: 'support', reason: 'Moved desks' },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(sana.getByRole('button', { name: 'Deactivate' }));
    dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Left the company' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(bodies[1]).toEqual({
        method: 'PATCH',
        path: `/v1/admin/team/${OPS}`,
        body: { isActive: false, reason: 'Left the company' },
      }),
    );
  });

  it('downgrading the last super admin is warned about', async () => {
    renderApp('/team', { status: 'signedIn', user: me });
    const mine = await row(/\(you\)/);
    fireEvent.click(mine.getByRole('button', { name: 'Change role' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Role'), { target: { value: 'ops' } });
    expect(dialog.getByText(/last active super admin/)).toBeTruthy();
  });
});
