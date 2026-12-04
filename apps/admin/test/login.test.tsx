import { act, cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCountdown } from '@/hooks/useCountdown';
import { tokenStore } from '@/lib/api';
import { renderApp, teamMember } from './render';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const apiError = (status: number, code: string, details?: unknown) =>
  json(status, { error: { code, message: code, details, requestId: 'r1' } });
const fetchMock = vi.fn<(r: Request) => Promise<Response>>();
/** The POST calls made so far: path and JSON body. */
const bodies = async () =>
  Promise.all(
    fetchMock.mock.calls
      .filter(([r]) => r.method === 'POST')
      .map(async ([r]) => [new URL(r.url).pathname, await r.clone().json()]),
  );

beforeEach(() => {
  fetchMock.mockReset();
  // Anything not queued with mockResolvedValueOnce: who am I, and the home page's health check.
  fetchMock.mockImplementation(async (r) => {
    const path = new URL(r.url).pathname;
    if (path === '/v1/auth/me') return json(200, teamMember(['ops']));
    if (path === '/v1/health')
      return json(200, { status: 'ok', checks: { database: 'up', redis: 'up' } });
    return json(500, { error: { code: 'INTERNAL', message: `unexpected ${path}` } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  tokenStore.set(null);
});

const signedIn = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresIn: 900,
  user: {
    id: '00000000-0000-4000-8000-000000000001',
    audience: 'admin',
    roles: ['ops'],
    garages: [],
  },
};

async function toCodeStep() {
  fetchMock.mockResolvedValueOnce(json(200, { sent: true, expiresInSeconds: 300 }));
  const app = renderApp('/login', { status: 'signedOut' });
  fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '0300 1234567' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByLabelText('Code');
  return app;
}
const enter = (code: string, label = 'Code', button = 'Continue') => {
  fireEvent.change(screen.getByLabelText(label), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: button }));
};
const ticket = (status: 'setup' | 'required') => ({
  secondFactor: { status, ticket: `ticket-${'x'.repeat(30)}`, expiresInSeconds: 300 },
});
const setupBody = { otpauthUrl: 'otpauth://totp/x', secret: 'ABCDEFGHABCDEFGH', qrSvg: '<svg/>' };
async function toSecondFactor(status: 'setup' | 'required') {
  const app = await toCodeStep();
  fetchMock.mockResolvedValueOnce(json(200, ticket(status)));
  if (status === 'setup') fetchMock.mockResolvedValueOnce(json(200, setupBody));
  enter('123456');
  await screen.findByLabelText('Authenticator code');
  return app;
}

describe('admin sign-in (admin/04)', () => {
  it('phone, then code: a wrong code says how many tries are left; the right one goes on', async () => {
    await toCodeStep();
    expect(screen.getByText('+923001234567')).toBeTruthy();
    expect(screen.getByText(/Send again in 60s/)).toBeTruthy();

    fetchMock.mockResolvedValueOnce(apiError(400, 'OTP_INVALID', { attemptsLeft: 4 }));
    enter('000000');
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong code. 4 tries left.');

    fetchMock.mockResolvedValueOnce(json(200, ticket('required')));
    enter('123456');
    expect(await screen.findByLabelText('Authenticator code')).toBeTruthy();
    // No token after the phone code alone.
    expect(tokenStore.get()).toBeNull();
    expect(await bodies()).toEqual([
      ['/v1/auth/otp/request', { phone: '+923001234567', audience: 'admin', language: 'en' }],
      ['/v1/auth/otp/verify', { phone: '+923001234567', audience: 'admin', code: '000000' }],
      ['/v1/auth/otp/verify', { phone: '+923001234567', audience: 'admin', code: '123456' }],
    ]);
  });

  it('the code must be 6 digits before it is sent', async () => {
    await toCodeStep();
    enter('12');
    expect((await screen.findByRole('alert')).textContent).toBe('Enter the 6 digits');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('after the 5th wrong try the code is locked: the field is disabled until a new code', async () => {
    await toCodeStep();
    fetchMock.mockResolvedValueOnce(apiError(400, 'OTP_LOCKED'));
    enter('000000');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Request a new code/);
    expect((screen.getByLabelText('Code') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('too many codes requested: says when to try again', async () => {
    fetchMock.mockResolvedValueOnce(apiError(429, 'RATE_LIMITED', { retryAfterSeconds: 400 }));
    renderApp('/login', { status: 'signedOut' });
    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '03001234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many codes requested. Try again in 7 minutes.',
    );
  });

  it('"Change number" goes back to the phone step', async () => {
    await toCodeStep();
    fireEvent.click(screen.getByRole('button', { name: 'Change number' }));
    expect(screen.getByLabelText('Phone number')).toBeTruthy();
  });
});

describe('second factor (admin/05)', () => {
  it('first sign-in: QR code and key, a code switches it on, then the recovery codes once', async () => {
    const { router } = await toSecondFactor('setup');
    expect(await screen.findByAltText('QR code for your authenticator app')).toBeTruthy();
    expect(screen.getByTestId('totp-key').textContent).toBe('ABCD EFGH ABCD EFGH');

    const codes = 'ABCDEFGHJK'.split('').map((c) => `${c}AAAA-BBBB${c}`);
    fetchMock.mockResolvedValueOnce(json(200, { ...signedIn, recoveryCodes: codes }));
    enter('654321', 'Authenticator code', 'Sign in');
    expect(await screen.findByText(codes[0]!)).toBeTruthy();
    expect(tokenStore.get()).toBe('access-1');
    expect(router.state.location.pathname).toBe('/login');

    const cont = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(cont.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/saved these codes/));
    fireEvent.click(cont);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    const [path, body] = (await bodies()).at(-1)!;
    expect(path).toBe('/v1/auth/2fa/verify');
    expect(body).toEqual({ ticket: ticket('setup').secondFactor.ticket, code: '654321' });
  });

  it('a recovery code instead of the authenticator', async () => {
    const { router } = await toSecondFactor('required');
    fireEvent.click(await screen.findByRole('button', { name: /Use a recovery code/ }));
    enter('12', 'Recovery code', 'Sign in');
    expect((await screen.findByRole('alert')).textContent).toMatch(/looks like/);

    fetchMock.mockResolvedValueOnce(json(200, { ...signedIn, recoveryCodesLeft: 9 }));
    enter('abcde-fgh23', 'Recovery code', 'Sign in');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    const [path, body] = (await bodies()).at(-1)!;
    expect(path).toBe('/v1/auth/2fa/recovery');
    expect(body).toMatchObject({ recoveryCode: 'abcde-fgh23' });
  });

  it('too many wrong codes: start again from the phone', async () => {
    await toSecondFactor('required');
    fetchMock.mockResolvedValueOnce(apiError(400, 'OTP_LOCKED'));
    enter('000000', 'Authenticator code', 'Sign in');
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('Phone number')).toBeTruthy();
  });

  it('an expired sign-in says so', async () => {
    await toSecondFactor('required');
    fetchMock.mockResolvedValueOnce(apiError(401, 'UNAUTHORIZED', { reason: 'ticket' }));
    enter('000000', 'Authenticator code', 'Sign in');
    expect((await screen.findByRole('alert')).textContent).toMatch(/expired/);
    expect(screen.getByRole('button', { name: 'Start again' })).toBeTruthy();
  });
});

describe('the resend timer', () => {
  it('counts down to zero, once a second', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useCountdown());
    expect(result.current.secondsLeft).toBe(0);
    act(() => result.current.start(3));
    expect(result.current.secondsLeft).toBe(3);
    act(() => void vi.advanceTimersByTime(1000));
    expect(result.current.secondsLeft).toBe(2);
    act(() => void vi.advanceTimersByTime(5000));
    expect(result.current.secondsLeft).toBe(0);
  });
});
