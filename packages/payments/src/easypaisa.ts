import { createCipheriv } from 'node:crypto';
import type { Checkout, CheckoutRequest, PaymentProvider, PaymentResult } from './types';
import { PaymentProviderError } from './types';
import { str } from './util';

export interface EasypaisaOptions {
  storeId: string;
  /** The 16-character hash key from the merchant portal. */
  hashKey: string;
  /** For the transaction inquiry API (basic credentials). */
  username: string;
  password: string;
  /** The merchant's Easypaisa account number, which the inquiry API needs. */
  accountNum: string;
  /** https://easypaystg.easypaisa.com.pk (sandbox) or https://easypay.easypaisa.com.pk */
  baseUrl: string;
  fetch?: typeof fetch;
}

/**
 * Easypaisa hosted checkout. The request is signed with `merchantHashedReq` (AES-128-ECB of the
 * sorted fields with the store's hash key, base64). Easypaisa sends the buyer back to postBackURL
 * with `orderRefNumber` and a status, but that redirect isn't signed, so a callback is never
 * trusted as it is: we ask Easypaisa's transaction inquiry API for the payment and use its answer.
 *
 * Built from Easypaisa's integration guide; check against the sandbox when the merchant account
 * exists (setup).
 */
export class EasypaisaProvider implements PaymentProvider {
  readonly name = 'easypaisa' as const;
  readonly callbackKind = 'browser' as const;
  constructor(private readonly o: EasypaisaOptions) {}

  /** merchantHashedReq for a set of fields. */
  hashRequest(fields: Record<string, string>): string {
    const plain = Object.keys(fields)
      .sort()
      .map((k) => `${k}=${fields[k]}`)
      .join('&');
    const cipher = createCipheriv('aes-128-ecb', Buffer.from(this.o.hashKey, 'utf8'), null);
    return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
  }

  checkout(req: CheckoutRequest): Checkout {
    const signed: Record<string, string> = {
      amount: req.amountPkr.toFixed(1),
      orderRefNum: req.merchantRef,
      paymentMethod: 'MA_PAYMENT_METHOD',
      postBackURL: req.callbackUrl,
      storeId: this.o.storeId,
      timeStamp: req.expiresAt.toISOString().slice(0, 19),
    };
    return {
      method: 'POST',
      url: `${this.o.baseUrl}/easypay/Index.jsf`,
      fields: {
        ...signed,
        mobileNum: req.phone ? `0${req.phone.slice(3)}` : '',
        merchantHashedReq: this.hashRequest(signed),
      },
    };
  }

  /** The redirect isn't signed: confirm it with the inquiry API, or refuse it. */
  async verifyCallback(body: Record<string, unknown>): Promise<PaymentResult | null> {
    const ref = str(body.orderRefNumber) || str(body.orderRefNum);
    if (!/^CF[0-9A-Z]{18}$/.test(ref)) return null;
    try {
      return await this.status(ref);
    } catch {
      return null;
    }
  }

  async status(merchantRef: string): Promise<PaymentResult> {
    const res = await (this.o.fetch ?? fetch)(
      `${this.o.baseUrl}/easypay-service/rest/v4/inquire-transaction`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Credentials: Buffer.from(`${this.o.username}:${this.o.password}`).toString('base64'),
        },
        body: JSON.stringify({
          orderId: merchantRef,
          storeId: this.o.storeId,
          accountNum: this.o.accountNum,
        }),
      },
    );
    if (!res.ok) throw new PaymentProviderError(`Easypaisa inquiry failed: HTTP ${res.status}`);
    const body = (await res.json()) as Record<string, unknown>;
    if (str(body.responseCode) !== '0000')
      throw new PaymentProviderError(`Easypaisa inquiry refused: ${str(body.responseCode)}`);
    const state = str(body.transactionStatus).toUpperCase();
    const outcome =
      state === 'PAID'
        ? 'paid'
        : state === 'PENDING' || state === 'INITIATED'
          ? 'pending'
          : 'failed';
    const amount = Number(str(body.transactionAmount));
    return {
      merchantRef: str(body.orderId) || merchantRef,
      outcome,
      providerRef: str(body.transactionId) || null,
      amountPkr: str(body.transactionAmount) !== '' && Number.isFinite(amount) ? amount : null,
      reason: outcome === 'failed' ? `${state} ${str(body.responseDesc)}`.trim() : null,
      raw: body,
    };
  }
}
