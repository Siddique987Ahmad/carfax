/** Life of a job: logged on the phone, synced, then approved or flagged by the checks, or rejected by ops. */
export const JOB_STATUSES = ['draft', 'submitted', 'approved', 'flagged', 'rejected'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** A workshop must be approved by ops before its jobs are accepted. */
export const GARAGE_STATUSES = ['pending', 'active', 'suspended'] as const;
export type GarageStatus = (typeof GARAGE_STATUSES)[number];

/**
 * Automatic checks on a job (workers/02, workers/03). A flagged job stays out of reports until
 * reviewed.
 */
export const FLAG_CODES = [
  'MILEAGE_DROP',
  'NO_PHOTO',
  'OCR_MISMATCH',
  'MANY_JOBS_SHORT_TIME',
  'FAR_FROM_GARAGE',
  'PHOTO_METADATA_MISMATCH',
] as const;
export type FlagCode = (typeof FLAG_CODES)[number];

/** Each flag in plain words, for garages and ops (api/10). The apps may translate by code. */
export const FLAG_DESCRIPTIONS: Readonly<Record<FlagCode, string>> = {
  MILEAGE_DROP: 'The odometer reading is lower than an earlier visit',
  NO_PHOTO: 'No odometer photo was received',
  OCR_MISMATCH: 'The reading in the photo differs from the typed reading',
  MANY_JOBS_SHORT_TIME: 'Many visits for this car within a few days',
  FAR_FROM_GARAGE: 'The photo was taken far from the garage',
  PHOTO_METADATA_MISMATCH:
    "The photo's own date or place doesn't match when and where the app took it",
};

/** A report order (db/11). A free order (price 0) skips `paid`: it's built while `pending` (workers/06). */
export const ORDER_STATUSES = ['pending', 'paid', 'delivered', 'refunded', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Outcome of a team visit to a garage (db/09, admin/15). `removed`: the garage is suspended. */
export const SPOT_CHECK_RESULTS = ['ok', 'issues', 'removed'] as const;
export type SpotCheckResult = (typeof SPOT_CHECK_RESULTS)[number];

/** A dealer's monthly plan (db/12, admin/18). `paused`: no monthly credits and no new reports. */
export const DEALER_STATUSES = ['active', 'paused', 'closed'] as const;
export type DealerStatus = (typeof DEALER_STATUSES)[number];

/**
 * Why a dealer's credit balance changed (db/12, admin/18): a manual `grant` by the team, the
 * `monthly` plan top-up, a report `use`, the month-end `expire`, or a `refund` of a used credit.
 */
export const CREDIT_REASONS = ['grant', 'monthly', 'use', 'expire', 'refund'] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];

/** A car owner's report of a wrong entry (db/12, admin/19). Open ones mark the job "under review". */
export const DISPUTE_STATUSES = ['open', 'fixed', 'rejected'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

/** How a buyer pays for a report (api/18). `card`: the card gateway chosen in setup. */
export const PAYMENT_PROVIDERS = ['jazzcash', 'easypaisa', 'card'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/**
 * A payment attempt (api/18). `initiated`: the buyer was sent to checkout. `expired`: no answer
 * from the provider 2 hours later. Only `initiated` changes; the others are final.
 */
export const PAYMENT_STATUSES = ['initiated', 'paid', 'failed', 'expired'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * How an owner proved a car is theirs (api/20): their phone is the customer phone on one of its
 * jobs, or they entered its full chassis number. A plate alone is never proof.
 */
export const CLAIM_METHODS = ['phone', 'chassis'] as const;
export type ClaimMethod = (typeof CLAIM_METHODS)[number];
