import type { PaymentProviderName } from '@carfax/shared';
import type { Checkout, CheckoutRequest, PaymentProvider, PaymentResult } from './types';
import { hmacSha256, sameSignature, str } from './util';

const SECRET = 'carfax-fake-payments';

/**
 * Stands in for every provider in development and tests (PAYMENTS_PROVIDER=fake). The "checkout"
 * is the website's dev page, which calls the API's simulate route; callbacks are signed like the
 * card gateway's, with a fixed secret. `answers` is what the status check gets back.
 */
export class FakeProvider implements PaymentProvider {
  readonly callbackKind = 'server' as const;
  readonly answers = new Map<string, PaymentResult>();
  constructor(
    readonly name: PaymentProviderName,
    private readonly checkoutBase: string,
  ) {}

  checkout(req: CheckoutRequest): Checkout {
    const params = new URLSearchParams({
      provider: this.name,
      ref: req.merchantRef,
      amount: String(req.amountPkr),
    });
    return { method: 'GET', url: `${this.checkoutBase}/dev/pay?${params}`, fields: {} };
  }

  /** A correctly signed callback, as the provider would send it. */
  callback(
    merchantRef: string,
    amountPkr: number,
    outcome: 'paid' | 'failed',
    transactionId = `FAKE-${merchantRef}`,
  ) {
    const body = {
      reference: merchantRef,
      transactionId,
      amount: String(amountPkr),
      status: outcome,
    };
    return { ...body, signature: hmacSha256(SECRET, Object.values(body).join('|')) };
  }

  async verifyCallback(body: Record<string, unknown>): Promise<PaymentResult | null> {
    const parts = [
      str(body.reference),
      str(body.transactionId),
      str(body.amount),
      str(body.status),
    ];
    if (
      !str(body.signature) ||
      !sameSignature(str(body.signature), hmacSha256(SECRET, parts.join('|')))
    )
      return null;
    const outcome = parts[3] === 'paid' ? 'paid' : 'failed';
    return {
      merchantRef: parts[0]!,
      outcome,
      providerRef: parts[1] || null,
      amountPkr: Number(parts[2]),
      reason: outcome === 'failed' ? 'declined (fake)' : null,
      raw: body,
    };
  }

  async status(merchantRef: string): Promise<PaymentResult> {
    return (
      this.answers.get(merchantRef) ?? {
        merchantRef,
        outcome: 'pending',
        providerRef: null,
        amountPkr: null,
        reason: null,
        raw: {},
      }
    );
  }
}
