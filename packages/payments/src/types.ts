import type { PaymentProviderName } from '@carfax/shared';

/** Where to send the buyer: the website posts (or links) these fields to the provider's page. */
export interface Checkout {
  method: 'GET' | 'POST';
  url: string;
  /** Form fields to post (POST) or already in the URL (GET: empty). */
  fields: Record<string, string>;
}

export interface CheckoutRequest {
  merchantRef: string;
  amountPkr: number;
  /** The order, for the provider's description. */
  orderId: string;
  /** Where the provider sends the buyer (and, for JazzCash and Easypaisa, the result) back to. */
  callbackUrl: string;
  /** '+923XXXXXXXXX', prefilled on wallet pages. */
  phone: string | null;
  /** When the buyer can no longer pay on this attempt. */
  expiresAt: Date;
}

/** What a provider says about one payment, after its signature (or a status query) checked out. */
export interface PaymentResult {
  merchantRef: string;
  outcome: 'paid' | 'failed' | 'pending';
  /** The provider's transaction id. */
  providerRef: string | null;
  /** What the provider says was paid, in rupees; checked against the order. */
  amountPkr: number | null;
  /** The provider's code and message, for a failure. */
  reason: string | null;
  /** The provider's fields, kept for support (never card numbers: hosted checkout only). */
  raw: Record<string, unknown>;
}

/**
 * One payment provider (api/18). Adding Safepay or PayFast later is one new file implementing
 * this. We never see card numbers or wallet PINs: the buyer pays on the provider's hosted page.
 */
export interface PaymentProvider {
  readonly name: PaymentProviderName;
  /**
   * `browser`: the provider sends the buyer's browser back to the callback with the result, so
   * the callback answers with a redirect to the website. `server`: a server-to-server webhook.
   */
  readonly callbackKind: 'browser' | 'server';
  checkout(req: CheckoutRequest): Checkout;
  /**
   * Checks a callback and reads it. Null when it can't be trusted (bad or missing signature, or
   * the provider doesn't confirm it): nothing may change then.
   */
  verifyCallback(body: Record<string, unknown>): Promise<PaymentResult | null>;
  /** Asks the provider about a payment whose callback never came (the status check job). */
  status(merchantRef: string, createdAt: Date): Promise<PaymentResult>;
}

export class PaymentProviderError extends Error {}
