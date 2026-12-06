import { createDecipheriv } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  CardGatewayProvider,
  checkPaymentsConfig,
  createPaymentProviders,
  EasypaisaProvider,
  FakeProvider,
  JazzCashProvider,
  newMerchantRef,
  paymentsEnv,
} from '../src/index';
import { z } from 'zod';

const REF = 'CF0123456789ABCDEFGH';
const req = {
  merchantRef: REF,
  amountPkr: 1500,
  orderId: '11111111-2222-4333-8444-555555555555',
  callbackUrl: 'https://api.example.pk/v1/payments/jazzcash/callback',
  phone: '+923001234567',
  expiresAt: new Date('2026-12-06T10:00:00Z'),
};
const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('JazzCash', () => {
  const jc = (f?: typeof fetch) =>
    new JazzCashProvider({
      merchantId: 'MC1',
      password: 'pw',
      integritySalt: 'salt123',
      baseUrl: 'https://sandbox.jazzcash.com.pk',
      fetch: f,
    });

  it('signs checkout: salt, then non-empty pp_ values sorted by name, HMAC-SHA256 upper-case', () => {
    const c = jc().checkout(req);
    expect(c.method).toBe('POST');
    expect(c.fields).toMatchObject({
      pp_Amount: '150000',
      pp_TxnRefNo: REF,
      pp_TxnExpiryDateTime: '20261206150000',
      ppmpf_1: '03001234567',
    });
    const { pp_SecureHash, ...rest } = c.fields;
    expect(pp_SecureHash).toBe(jc().sign(rest));
    expect(pp_SecureHash).toMatch(/^[0-9A-F]{64}$/);
  });

  it('a signed success callback is paid; a tampered amount or missing hash is refused', async () => {
    const body: Record<string, string> = {
      pp_TxnRefNo: REF,
      pp_Amount: '150000',
      pp_ResponseCode: '000',
      pp_ResponseMessage: 'Success',
      pp_RetreivalReferenceNo: 'JC778899',
      pp_MerchantID: 'MC1',
    };
    body.pp_SecureHash = jc().sign(body);
    expect(await jc().verifyCallback(body)).toMatchObject({
      merchantRef: REF,
      outcome: 'paid',
      amountPkr: 1500,
      providerRef: 'JC778899',
    });
    expect(await jc().verifyCallback({ ...body, pp_Amount: '100' })).toBeNull();
    expect(await jc().verifyCallback({ ...body, pp_SecureHash: '' })).toBeNull();
  });

  it('a declined callback is failed with the code; 124 is still pending', async () => {
    const failed: Record<string, string> = {
      pp_TxnRefNo: REF,
      pp_Amount: '150000',
      pp_ResponseCode: '199',
      pp_ResponseMessage: 'Declined',
    };
    failed.pp_SecureHash = jc().sign(failed);
    expect(await jc().verifyCallback(failed)).toMatchObject({
      outcome: 'failed',
      reason: '199 Declined',
    });
    const waiting: Record<string, string> = {
      pp_TxnRefNo: REF,
      pp_Amount: '150000',
      pp_ResponseCode: '124',
    };
    waiting.pp_SecureHash = jc().sign(waiting);
    expect((await jc().verifyCallback(waiting))!.outcome).toBe('pending');
  });

  it('status asks the inquiry API and reads the payment code', async () => {
    const f = json({
      pp_ResponseCode: '000',
      pp_PaymentResponseCode: '121',
      pp_Amount: '150000',
      pp_RetreivalReferenceNo: 'JC1',
    });
    expect(await jc(f).status(REF)).toMatchObject({
      outcome: 'paid',
      amountPkr: 1500,
      merchantRef: REF,
    });
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe('https://sandbox.jazzcash.com.pk/ApplicationAPI/API/PaymentInquiry/Inquire');
    expect(JSON.parse(init.body)).toMatchObject({ pp_TxnRefNo: REF, pp_MerchantID: 'MC1' });
    await expect(jc(json({}, 500)).status(REF)).rejects.toThrow(/HTTP 500/);
  });
});

describe('Easypaisa', () => {
  const ep = (f?: typeof fetch) =>
    new EasypaisaProvider({
      storeId: '4321',
      hashKey: '0123456789ABCDEF',
      username: 'u',
      password: 'p',
      accountNum: '99',
      baseUrl: 'https://easypaystg.easypaisa.com.pk',
      fetch: f,
    });

  it('merchantHashedReq is AES-128-ECB of the sorted fields', () => {
    const c = ep().checkout(req);
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from('0123456789ABCDEF'), null);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(c.fields.merchantHashedReq!, 'base64')),
      decipher.final(),
    ]).toString();
    expect(plain).toMatch(
      /^amount=1500\.0&orderRefNum=CF0123456789ABCDEFGH&paymentMethod=MA_PAYMENT_METHOD&postBackURL=https:.*&storeId=4321&timeStamp=/,
    );
  });

  it('the unsigned redirect is trusted only through the inquiry API', async () => {
    const paid = json({
      responseCode: '0000',
      orderId: REF,
      transactionStatus: 'PAID',
      transactionAmount: '1500.0',
      transactionId: 'EP55',
    });
    expect(await ep(paid).verifyCallback({ orderRefNumber: REF, status: '0000' })).toMatchObject({
      outcome: 'paid',
      amountPkr: 1500,
      providerRef: 'EP55',
    });
    const down = json({}, 503);
    expect(await ep(down).verifyCallback({ orderRefNumber: REF, status: '0000' })).toBeNull();
    expect(await ep(paid).verifyCallback({ orderRefNumber: 'not-ours' })).toBeNull();
    const failed = json({
      responseCode: '0000',
      orderId: REF,
      transactionStatus: 'FAILED',
      transactionAmount: '1500.0',
    });
    expect((await ep(failed).status(REF)).outcome).toBe('failed');
  });
});

describe('card gateway', () => {
  const card = (f?: typeof fetch) =>
    new CardGatewayProvider({
      merchantId: 'M9',
      secret: 'shh',
      checkoutUrl: 'https://pay.example/checkout',
      apiUrl: 'https://api.pay.example',
      fetch: f,
    });

  it('a signed webhook is read; any changed field is refused', async () => {
    const parts = { reference: REF, transactionId: 'T1', amount: '1500', status: 'captured' };
    const body = { ...parts, signature: card().sign(Object.values(parts)) };
    expect(await card().verifyCallback(body)).toMatchObject({
      outcome: 'paid',
      amountPkr: 1500,
      providerRef: 'T1',
    });
    expect(await card().verifyCallback({ ...body, amount: '15' })).toBeNull();
    expect(await card().verifyCallback({ ...body, signature: undefined })).toBeNull();
  });

  it('checkout is a signed GET to the hosted page; status 404 is pending', async () => {
    const c = card().checkout(req);
    expect(c.method).toBe('GET');
    expect(new URL(c.url).searchParams.get('reference')).toBe(REF);
    expect((await card(json({}, 404)).status(REF)).outcome).toBe('pending');
  });
});

describe('config', () => {
  const parse = (env: Record<string, string>) => z.object(paymentsEnv).parse(env);

  it('fake mode gives every provider a fake; sandbox only the ones with settings', () => {
    const fake = createPaymentProviders(parse({}), { webUrl: 'http://web' });
    expect(Object.keys(fake)).toEqual(['jazzcash', 'easypaisa', 'card']);
    expect(fake.card).toBeInstanceOf(FakeProvider);
    const sandbox = createPaymentProviders(
      parse({
        PAYMENTS_PROVIDER: 'sandbox',
        JAZZCASH_MERCHANT_ID: 'a',
        JAZZCASH_PASSWORD: 'b',
        JAZZCASH_INTEGRITY_SALT: 'c',
      }),
      { webUrl: 'http://web' },
    );
    expect(Object.keys(sandbox)).toEqual(['jazzcash']);
  });

  it('production must take real payments', () => {
    expect(checkPaymentsConfig({ ...parse({}), NODE_ENV: 'production' })).toEqual([
      ['PAYMENTS_PROVIDER', 'production takes real payments: set live'],
    ]);
  });

  it('merchant refs are 20 letters and digits, starting CF', () => {
    const refs = new Set(Array.from({ length: 200 }, newMerchantRef));
    expect(refs.size).toBe(200);
    for (const r of refs) expect(r).toMatch(/^CF[0-9A-Z]{18}$/);
  });
});
