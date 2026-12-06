import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../src/lib/config';

const base = {
  NEXT_PUBLIC_API_URL: 'http://localhost:3000',
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3001',
};

describe('website config (web/01)', () => {
  it('loads with defaults', () => {
    expect(loadServerConfig(base)).toMatchObject({
      SITE_ENV: 'development',
      NODE_ENV: 'development',
    });
  });

  it('a missing API address fails, naming the variable', () => {
    expect(() => loadServerConfig({ NEXT_PUBLIC_SITE_URL: base.NEXT_PUBLIC_SITE_URL })).toThrow(
      /NEXT_PUBLIC_API_URL/,
    );
  });

  it('production must be https', () => {
    expect(() => loadServerConfig({ ...base, SITE_ENV: 'production' })).toThrow(/https/);
    expect(
      loadServerConfig({
        NEXT_PUBLIC_API_URL: 'https://api.example.pk',
        NEXT_PUBLIC_SITE_URL: 'https://example.pk',
        SITE_ENV: 'production',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4AAA',
      }).SITE_ENV,
    ).toBe('production');
  });

  it('production needs the Turnstile key; elsewhere an empty value means not set (web/05)', () => {
    const live = {
      NEXT_PUBLIC_API_URL: 'https://api.example.pk',
      NEXT_PUBLIC_SITE_URL: 'https://example.pk',
      SITE_ENV: 'production',
    };
    expect(() => loadServerConfig({ ...live, NEXT_PUBLIC_TURNSTILE_SITE_KEY: '' })).toThrow(
      /Turnstile/,
    );
    const local = loadServerConfig({ ...base, NEXT_PUBLIC_GARAGE_APP_URL: '' });
    expect(local.NEXT_PUBLIC_GARAGE_APP_URL).toBeUndefined();
  });
});
