/**
 * Removes plates, chassis numbers, order ids and link tokens from URLs before they go to analytics
 * or error reports (web/11): the product doc's privacy stance, and a share or bill token in a URL
 * would let anyone open that report or bill. `/check/LEA1234` becomes `/check/:number`, query
 * strings (`/search?q=…`) are dropped, and phone numbers anywhere are masked.
 */
const PRIVATE_SEGMENTS: [RegExp, string][] = [
  [/\/check\/[^/?#]+/g, '/check/:number'],
  [/\/reports\/[^/?#]+/g, '/reports/:id'],
  [/\/s\/[^/?#]+/g, '/s/:token'],
  [/\/b\/[^/?#]+/g, '/b/:token'],
  [/\/v\/[^/?#]+/g, '/v/:code'],
];

const PHONE = /(?:(?:\+|00)?92[\s-]?|0)?3\d{2}[\s-]?\d{7}(?!\d)/g;

export function scrubUrl(url: string): string {
  let out = url.replace(/[?#].*$/, '');
  for (const [pattern, replacement] of PRIVATE_SEGMENTS) out = out.replace(pattern, replacement);
  return out.replace(PHONE, '[phone]');
}

/** Masks phone numbers in free text (error messages can quote what someone typed). */
export const scrubText = (text: string) => text.replace(PHONE, '[phone]');
