import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const hmacSha256 = (key: string, data: string) =>
  createHmac('sha256', key).update(data, 'utf8').digest('hex');

/** Compares two signatures without leaking where they differ. */
export function sameSignature(a: string, b: string): boolean {
  const x = Buffer.from(a.toLowerCase());
  const y = Buffer.from(b.toLowerCase());
  return x.length === y.length && timingSafeEqual(x, y);
}

const ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Our reference for a payment attempt: 'CF' + 18 characters, letters and digits only, which
 * JazzCash (pp_TxnRefNo, 20 at most) and Easypaisa (orderRefNum) both accept.
 */
export function newMerchantRef(): string {
  const bytes = randomBytes(18);
  let ref = 'CF';
  for (const b of bytes) ref += ALPHABET[b % ALPHABET.length];
  return ref;
}

/** yyyyMMddHHmmss in Pakistan time (UTC+5, no daylight saving), as JazzCash wants. */
export function pkTimestamp(date: Date): string {
  const pk = new Date(date.getTime() + 5 * 3600_000);
  return pk.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
