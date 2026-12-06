import type { Checkout, CheckoutRequest, PaymentProvider, PaymentResult } from './types';
import { PaymentProviderError } from './types';
import { hmacSha256, pkTimestamp, sameSignature, str } from './util';

export interface JazzCashOptions {
  merchantId: string;
  password: string;
  integritySalt: string;
  /** https://sandbox.jazzcash.com.pk or https://payments.jazzcash.com.pk */
  baseUrl: string;
  fetch?: typeof fetch;
}

/**
 * JazzCash hosted checkout ("Page Redirection", v1.1). The buyer pays on JazzCash's page, which
 * posts the result back to pp_ReturnURL from their browser. Every request and response carries
 * pp_SecureHash: an HMAC-SHA256, keyed with the integrity salt, of the salt and the non-empty pp_
 * values sorted by field name, joined with '&'. Amounts are in paisa.
 *
 * Built from JazzCash's integration guide; check the field list against the sandbox when the
 * merchant account exists (setup).
 */
export class JazzCashProvider implements PaymentProvider {
  readonly name = 'jazzcash' as const;
  readonly callbackKind = 'browser' as const;
  constructor(private readonly o: JazzCashOptions) {}

  /** The pp_SecureHash for a set of fields (pp_SecureHash itself is left out). */
  sign(fields: Record<string, unknown>): string {
    const values = Object.keys(fields)
      .filter((k) => k.startsWith('pp_') && k !== 'pp_SecureHash' && str(fields[k]) !== '')
      .sort()
      .map((k) => str(fields[k]));
    return hmacSha256(
      this.o.integritySalt,
      [this.o.integritySalt, ...values].join('&'),
    ).toUpperCase();
  }

  checkout(req: CheckoutRequest): Checkout {
    const fields: Record<string, string> = {
      pp_Version: '1.1',
      pp_TxnType: '',
      pp_Language: 'EN',
      pp_MerchantID: this.o.merchantId,
      pp_Password: this.o.password,
      pp_TxnRefNo: req.merchantRef,
      pp_Amount: String(req.amountPkr * 100),
      pp_TxnCurrency: 'PKR',
      pp_TxnDateTime: pkTimestamp(new Date()),
      pp_TxnExpiryDateTime: pkTimestamp(req.expiresAt),
      pp_BillReference: `order${req.orderId.replaceAll('-', '').slice(0, 12)}`,
      pp_Description: 'Car history report',
      pp_ReturnURL: req.callbackUrl,
      ppmpf_1: req.phone ? `0${req.phone.slice(3)}` : '',
    };
    fields.pp_SecureHash = this.sign(fields);
    return {
      method: 'POST',
      url: `${this.o.baseUrl}/CustomerPortal/transactionmanagement/merchantform/`,
      fields,
    };
  }

  async verifyCallback(body: Record<string, unknown>): Promise<PaymentResult | null> {
    const hash = str(body.pp_SecureHash);
    if (!hash || !sameSignature(hash, this.sign(body))) return null;
    if (str(body.pp_MerchantID) && str(body.pp_MerchantID) !== this.o.merchantId) return null;
    return this.read(body, str(body.pp_ResponseCode));
  }

  async status(merchantRef: string): Promise<PaymentResult> {
    const req: Record<string, string> = {
      pp_TxnRefNo: merchantRef,
      pp_MerchantID: this.o.merchantId,
      pp_Password: this.o.password,
    };
    req.pp_SecureHash = this.sign(req);
    const res = await (this.o.fetch ?? fetch)(
      `${this.o.baseUrl}/ApplicationAPI/API/PaymentInquiry/Inquire`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
      },
    );
    if (!res.ok) throw new PaymentProviderError(`JazzCash inquiry failed: HTTP ${res.status}`);
    const body = (await res.json()) as Record<string, unknown>;
    if (str(body.pp_SecureHash) && !sameSignature(str(body.pp_SecureHash), this.sign(body)))
      throw new PaymentProviderError('JazzCash inquiry answer has a bad signature');
    if (str(body.pp_ResponseCode) !== '000')
      throw new PaymentProviderError(`JazzCash inquiry refused: ${str(body.pp_ResponseCode)}`);
    // The inquiry's own code is 000 when it worked; the payment's is pp_PaymentResponseCode.
    return this.read({ ...body, pp_TxnRefNo: merchantRef }, str(body.pp_PaymentResponseCode));
  }

  private read(body: Record<string, unknown>, code: string): PaymentResult {
    // 000 / 121: paid. 124 / 157: waiting for the buyer (voucher or wallet approval).
    const outcome =
      code === '000' || code === '121'
        ? 'paid'
        : code === '124' || code === '157'
          ? 'pending'
          : 'failed';
    const paisa = Number(str(body.pp_Amount));
    return {
      merchantRef: str(body.pp_TxnRefNo),
      outcome,
      providerRef: str(body.pp_RetreivalReferenceNo) || str(body.pp_AuthCode) || null,
      amountPkr: Number.isFinite(paisa) && str(body.pp_Amount) !== '' ? paisa / 100 : null,
      reason: outcome === 'failed' ? `${code} ${str(body.pp_ResponseMessage)}`.trim() : null,
      raw: { ...body, pp_Password: undefined },
    };
  }
}
