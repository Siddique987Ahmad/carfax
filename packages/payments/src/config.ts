import type { PaymentProviderName } from '@carfax/shared';
import { z } from 'zod';
import { CardGatewayProvider } from './card';
import { EasypaisaProvider } from './easypaisa';
import { FakeProvider } from './fake';
import { JazzCashProvider } from './jazzcash';
import type { PaymentProvider } from './types';

const optional = z
  .string()
  .optional()
  .transform((v) => v || undefined);

/**
 * Payment settings, shared by the API (checkout, callbacks) and the workers (status checks).
 * Add these to an app's config schema and check them with `checkPaymentsConfig`.
 */
export const paymentsEnv = {
  /**
   * fake: simulated payments (development, tests). sandbox: the providers' test systems. live:
   * real money. Production must be live; a provider without its settings is unavailable.
   */
  PAYMENTS_PROVIDER: z.enum(['fake', 'sandbox', 'live']).default('fake'),
  /** The API's public address, for the callback URLs the providers call. */
  API_PUBLIC_URL: z.url().default('http://localhost:3000'),
  JAZZCASH_MERCHANT_ID: optional,
  JAZZCASH_PASSWORD: optional,
  JAZZCASH_INTEGRITY_SALT: optional,
  EASYPAISA_STORE_ID: optional,
  EASYPAISA_HASH_KEY: optional,
  EASYPAISA_USERNAME: optional,
  EASYPAISA_PASSWORD: optional,
  EASYPAISA_ACCOUNT_NUM: optional,
  CARD_MERCHANT_ID: optional,
  CARD_SECRET: optional,
  CARD_CHECKOUT_URL: optional,
  CARD_API_URL: optional,
};
export type PaymentsConfig = z.output<z.ZodObject<typeof paymentsEnv>>;

export function checkPaymentsConfig(c: PaymentsConfig & { NODE_ENV?: string }): [string, string][] {
  const problems: [string, string][] = [];
  if (c.NODE_ENV === 'production' && c.PAYMENTS_PROVIDER !== 'live')
    problems.push(['PAYMENTS_PROVIDER', 'production takes real payments: set live']);
  if (c.EASYPAISA_HASH_KEY && Buffer.byteLength(c.EASYPAISA_HASH_KEY) !== 16)
    problems.push(['EASYPAISA_HASH_KEY', 'the Easypaisa hash key is 16 characters']);
  return problems;
}

const HOSTS = {
  sandbox: {
    jazzcash: 'https://sandbox.jazzcash.com.pk',
    easypaisa: 'https://easypaystg.easypaisa.com.pk',
  },
  live: {
    jazzcash: 'https://payments.jazzcash.com.pk',
    easypaisa: 'https://easypay.easypaisa.com.pk',
  },
};

/**
 * The providers that are set up. In fake mode, every provider is a FakeProvider; otherwise a
 * provider is included only when all its settings are present (the others refuse checkout).
 */
export function createPaymentProviders(
  c: PaymentsConfig,
  opts: { webUrl: string; fetch?: typeof fetch },
): Partial<Record<PaymentProviderName, PaymentProvider>> {
  if (c.PAYMENTS_PROVIDER === 'fake')
    return {
      jazzcash: new FakeProvider('jazzcash', opts.webUrl),
      easypaisa: new FakeProvider('easypaisa', opts.webUrl),
      card: new FakeProvider('card', opts.webUrl),
    };
  const hosts = HOSTS[c.PAYMENTS_PROVIDER];
  const out: Partial<Record<PaymentProviderName, PaymentProvider>> = {};
  if (c.JAZZCASH_MERCHANT_ID && c.JAZZCASH_PASSWORD && c.JAZZCASH_INTEGRITY_SALT)
    out.jazzcash = new JazzCashProvider({
      merchantId: c.JAZZCASH_MERCHANT_ID,
      password: c.JAZZCASH_PASSWORD,
      integritySalt: c.JAZZCASH_INTEGRITY_SALT,
      baseUrl: hosts.jazzcash,
      fetch: opts.fetch,
    });
  if (
    c.EASYPAISA_STORE_ID &&
    c.EASYPAISA_HASH_KEY &&
    c.EASYPAISA_USERNAME &&
    c.EASYPAISA_PASSWORD &&
    c.EASYPAISA_ACCOUNT_NUM
  )
    out.easypaisa = new EasypaisaProvider({
      storeId: c.EASYPAISA_STORE_ID,
      hashKey: c.EASYPAISA_HASH_KEY,
      username: c.EASYPAISA_USERNAME,
      password: c.EASYPAISA_PASSWORD,
      accountNum: c.EASYPAISA_ACCOUNT_NUM,
      baseUrl: hosts.easypaisa,
      fetch: opts.fetch,
    });
  if (c.CARD_MERCHANT_ID && c.CARD_SECRET && c.CARD_CHECKOUT_URL && c.CARD_API_URL)
    out.card = new CardGatewayProvider({
      merchantId: c.CARD_MERCHANT_ID,
      secret: c.CARD_SECRET,
      checkoutUrl: c.CARD_CHECKOUT_URL,
      apiUrl: c.CARD_API_URL,
      fetch: opts.fetch,
    });
  return out;
}
