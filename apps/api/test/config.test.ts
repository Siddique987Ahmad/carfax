import { afterEach, describe, expect, it } from 'vitest';
import { getConfig, resetConfigForTests } from '../src/config';

const base = {
  DATABASE_URL: 'postgres://carfax_app:x@localhost/carfax',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(32),
  OTP_SECRET: 'y'.repeat(32),
  TOTP_ENCRYPTION_KEY: 'z'.repeat(32),
};

describe('config', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetConfigForTests();
  });
  const load = (env: Record<string, string>) => {
    process.env = { ...saved, ...base, ...env };
    resetConfigForTests();
    return getConfig();
  };

  it('production refuses the console and memory messaging providers', () => {
    expect(() => load({ NODE_ENV: 'production', MESSAGING_PROVIDER: 'console' })).toThrow(
      /MESSAGING_PROVIDER/,
    );
    expect(() => load({ NODE_ENV: 'production', MESSAGING_PROVIDER: 'memory' })).toThrow(
      /MESSAGING_PROVIDER/,
    );
  });

  it('live messaging needs WhatsApp or an SMS gateway, and WhatsApp needs its webhook secrets', () => {
    expect(() => load({ MESSAGING_PROVIDER: 'live' })).toThrow(/WHATSAPP_\* or SMS_URL/);
    expect(() => load({ MESSAGING_PROVIDER: 'live', WHATSAPP_PHONE_NUMBER_ID: '1' })).toThrow(
      /both/,
    );
    const whatsapp = {
      MESSAGING_PROVIDER: 'live',
      WHATSAPP_PHONE_NUMBER_ID: '1',
      WHATSAPP_ACCESS_TOKEN: 'x',
    };
    expect(() => load(whatsapp)).toThrow(/WHATSAPP_APP_SECRET/);
    expect(
      load({ ...whatsapp, WHATSAPP_APP_SECRET: 's', WHATSAPP_VERIFY_TOKEN: 'v' })
        .MESSAGING_PROVIDER,
    ).toBe('live');
    expect(
      load({ MESSAGING_PROVIDER: 'live', SMS_URL: 'https://sms.example.pk/send?to={to}' }).SMS_URL,
    ).toBeDefined();
    expect(() =>
      load({ MESSAGING_PROVIDER: 'live', SMS_URL: 'https://x', SMS_SUCCESS_PATTERN: '(' }),
    ).toThrow(/SMS_SUCCESS_PATTERN/);
  });

  it('production needs the Turnstile secret for the human check (api/14)', () => {
    const prod = {
      NODE_ENV: 'production',
      MESSAGING_PROVIDER: 'live',
      SMS_URL: 'https://sms.example.pk/send?to={to}',
      PAYMENTS_PROVIDER: 'live',
    };
    expect(() => load(prod)).toThrow(/TURNSTILE_SECRET_KEY/);
    expect(load({ ...prod, TURNSTILE_SECRET_KEY: 'secret' }).TURNSTILE_SECRET_KEY).toBe('secret');
  });

  it('production must take real payments (api/18)', () => {
    expect(() => load({ NODE_ENV: 'production', PAYMENTS_PROVIDER: 'fake' })).toThrow(
      /PAYMENTS_PROVIDER/,
    );
  });

  it('refuses short secrets', () => {
    expect(() => load({ JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it("refuses the migration owner's connection as DATABASE_URL", () => {
    expect(() =>
      load({ MIGRATION_DATABASE_URL: base.DATABASE_URL, NODE_ENV: 'development' }),
    ).toThrow(/row-level security/);
  });
});
