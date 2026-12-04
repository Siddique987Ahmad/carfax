import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readConfig } from '@/config';
import { renderApp } from './render';

afterEach(cleanup);
const at = (path: string) =>
  renderApp(path, path.startsWith('/login') ? { status: 'signedOut' } : undefined);

describe('config', () => {
  it('needs VITE_API_URL, as an http(s) URL, and drops a trailing slash', () => {
    expect(readConfig({ VITE_API_URL: 'https://api.example.pk/' })).toEqual({
      apiUrl: 'https://api.example.pk',
    });
    expect(() => readConfig({})).toThrow(/VITE_API_URL is not set/);
    expect(() => readConfig({ VITE_API_URL: 'not a url' })).toThrow(/not a URL/);
    expect(() => readConfig({ VITE_API_URL: 'ftp://x.pk' })).toThrow(/http/);
  });
});

describe('routes', () => {
  it('/ is the dashboard placeholder, inside the shell', () => {
    at('/');
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.getByText('http://api.test')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
  });

  it('/login has the phone field, without the shell', () => {
    at('/login');
    expect(screen.getByLabelText('Phone number')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('anything else is not found', () => {
    at('/nope');
    expect(screen.getByText('Page not found')).toBeTruthy();
  });
});

describe('login form', () => {
  it('checks the phone number with the shared schema before submitting', async () => {
    at('/login');
    const phone = screen.getByLabelText('Phone number');
    fireEvent.change(phone, { target: { value: '12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Pakistani mobile/);
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(phone, { target: { value: '0300 1234567' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
