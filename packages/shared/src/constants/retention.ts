/**
 * How long data is kept before the nightly clean-up removes it (workers/08). In one place, to be
 * updated after the data protection advice the product doc asks for.
 *
 * Never deleted, whatever these say: jobs and their photos, audit logs (admin/20), and paid or
 * built report orders. They're the product's evidence.
 */
export const RETENTION_DAYS = {
  /** A photo uploaded to storage whose job never synced (deleted on the phone, a lost phone). */
  orphanPhoto: 7,
  /** Refresh tokens once revoked, rotated or expired. (Login codes expire in Redis by themselves.) */
  deadRefreshToken: 1,
  /** A report order that was never paid, so never built. */
  unpaidOrder: 30,
  /** The caller's IP hash on a public search (api/15); the search row itself stays for the metrics. */
  searchIpHash: 30,
} as const;
