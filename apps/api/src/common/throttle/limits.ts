/**
 * Every rate limit in one place (api/14). Starting points from the plan; review them after a month
 * of real traffic. `by`: what is counted, the caller's IP or their account.
 */
export const LIMITS = {
  /** OTP requests from one IP (the per-phone limit, 3 per 15 min, is in OtpService). */
  otpRequestIp: { limit: 10, windowSeconds: 3600, by: 'ip' },
  /** Public car search (api/15). A human check from the 6th search in the hour. */
  search: { limit: 20, windowSeconds: 3600, by: 'ip', humanCheckAfter: 5 },
  /** Free reports per account per day (api/16). */
  freeReports: { limit: 5, windowSeconds: 86_400, by: 'account' },
  /** Re-sending a report link to the buyer's phone (api/17): each one is a paid message. */
  reportSend: { limit: 5, windowSeconds: 3600, by: 'account' },
  /** Opening shared report links (api/17): enough for a dealer's buyers, not for guessing. */
  sharedReport: { limit: 60, windowSeconds: 3600, by: 'ip' },
  /** QR verification (web/10): a scan per PDF; many more from one IP is someone guessing codes. */
  verifyReport: { limit: 30, windowSeconds: 3600, by: 'ip' },
  /** Car ownership claims (api/20): a wrong chassis number is a guess; don't allow many. */
  ownerClaim: { limit: 10, windowSeconds: 3600, by: 'account' },
  /** Garage sign-ups from the website (web/05): one is enough; retries after a typo are fine. */
  garageApplication: { limit: 5, windowSeconds: 3600, by: 'ip' },
  /** Disputes an owner files (api/20): each one is work for ops. */
  disputes: { limit: 10, windowSeconds: 86_400, by: 'account' },
  /**
   * Garage app sync pushes. The plan says per device; a sign-in has no device id, so it's per
   * account, which is the same for a phone used by one person.
   */
  sync: { limit: 60, windowSeconds: 3600, by: 'account' },
} as const satisfies Record<string, LimitRule>;

export interface LimitRule {
  limit: number;
  windowSeconds: number;
  by: 'ip' | 'account';
  /** From this many requests in the window, a Cloudflare Turnstile token is required. */
  humanCheckAfter?: number;
}
export type LimitName = keyof typeof LIMITS;
