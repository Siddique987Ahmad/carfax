import { z } from 'zod';

/**
 * Stable error codes in every API error response: `{ error: { code, message, details?, requestId } }`.
 * The apps translate these codes into Urdu and English; `message` is for developers and logs.
 * Never change a code's meaning once the apps use it; add a new one instead.
 */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  /** You're in several garages: say which one with the X-Garage-Id header (api/04). */
  'GARAGE_REQUIRED',
  /** The garage is waiting for approval: it can be viewed and set up, but no jobs yet. */
  'GARAGE_PENDING',
  /** The garage is suspended: it can be viewed, not changed. */
  'GARAGE_SUSPENDED',
  /** The job's customer has no phone number, so the bill can't be sent on WhatsApp (api/12). */
  'NO_CUSTOMER_PHONE',
  /** The customer replied STOP to our WhatsApp: no more reminders to them (workers/05). */
  'CUSTOMER_OPTED_OUT',
  /** Wrong code; details.attemptsLeft says how many tries remain (api/03). */
  'OTP_INVALID',
  /** No valid code: expired, already used, or never requested. Ask for a new one. */
  'OTP_EXPIRED',
  /** Too many wrong tries; the code is gone. Ask for a new one. */
  'OTP_LOCKED',
  /** The plate or chassis belongs to another car: merge the two instead (admin/12, admin/13); details.carId. */
  'MERGE_INSTEAD',
  'SERVICE_UNAVAILABLE',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
    /** Quote this to support; it finds the request in the logs and in Sentry. */
    requestId: z.string(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
