import type { Checkout, CheckoutRequest, PaymentProvider, PaymentResult } from './types';
import { PaymentProviderError } from './types';
import { hmacSha256, sameSignature, str } from './util';

export interface CardGatewayOptions {
  merchantId: string;
  /** Shared secret for signing requests and checking webhooks. */
  secret: string;
  /** The gateway's hosted payment page. */
  checkoutUrl: string;
  /** The gateway's API, for status checks. */
  apiUrl: string;
  fetch?: typeof fetch;
}

/**
 * Card payments through a hosted-checkout gateway. Which gateway is still open (decided with the
 * merchant accounts in setup), so this is the common shape such gateways use: a signed redirect
 * to their page, a server-to-server webhook signed with HMAC-SHA256 over
 * `reference|transactionId|amount|status`, and a status API. When the gateway is chosen, adapt
 * the field names here; nothing outside this file changes.
 */
export class CardGatewayProvider implements PaymentProvider {
  readonly name = 'card' as const;
  readonly callbackKind = 'server' as const;
  constructor(private readonly o: CardGatewayOptions) {}

  sign(parts: (string | number)[]): string {
    return hmacSha256(this.o.secret, parts.join('|'));
  }

  checkout(req: CheckoutRequest): Checkout {
    const params = new URLSearchParams({
      merchant: this.o.merchantId,
      reference: req.merchantRef,
      amount: String(req.amountPkr),
      currency: 'PKR',
      returnUrl: req.callbackUrl,
      expiresAt: req.expiresAt.toISOString(),
    });
    params.set('signature', this.sign([this.o.merchantId, req.merchantRef, req.amountPkr, 'PKR']));
    return { method: 'GET', url: `${this.o.checkoutUrl}?${params}`, fields: {} };
  }

  async verifyCallback(body: Record<string, unknown>): Promise<PaymentResult | null> {
    const parts = [
      str(body.reference),
      str(body.transactionId),
      str(body.amount),
      str(body.status),
    ];
    const signature = str(body.signature);
    if (!signature || !parts[0] || !sameSignature(signature, this.sign(parts))) return null;
    return this.read(body);
  }

  async status(merchantRef: string): Promise<PaymentResult> {
    const res = await (this.o.fetch ?? fetch)(`${this.o.apiUrl}/payments/${merchantRef}`, {
      headers: { authorization: `Bearer ${this.o.secret}` },
    });
    if (res.status === 404)
      return {
        merchantRef,
        outcome: 'pending',
        providerRef: null,
        amountPkr: null,
        reason: null,
        raw: {},
      };
    if (!res.ok) throw new PaymentProviderError(`card gateway status failed: HTTP ${res.status}`);
    return this.read((await res.json()) as Record<string, unknown>);
  }

  private read(body: Record<string, unknown>): PaymentResult {
    const status = str(body.status).toLowerCase();
    const outcome =
      status === 'paid' || status === 'captured'
        ? 'paid'
        : status === 'pending'
          ? 'pending'
          : 'failed';
    const amount = Number(str(body.amount));
    return {
      merchantRef: str(body.reference),
      outcome,
      providerRef: str(body.transactionId) || null,
      amountPkr: str(body.amount) !== '' && Number.isFinite(amount) ? amount : null,
      reason: outcome === 'failed' ? `${status} ${str(body.message)}`.trim() : null,
      raw: { ...body, signature: undefined },
    };
  }
}
