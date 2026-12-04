import { ApiRequestError, type Schema, unwrap } from '@carfax/api-client';
import { api, tokenStore } from '@/lib/api';

/** Asks the API to send a login code to a team member's phone (admin/04). */
export const requestCode = (phone: string, channel?: 'sms') =>
  unwrap(
    api.POST('/v1/auth/otp/request', {
      body: { phone, audience: 'admin', language: 'en', ...(channel ? { channel } : {}) },
    }),
  );

export type SecondFactor = Schema<'SecondFactorNeededDto'>['secondFactor'];
export type AdminSignedIn = Schema<'AdminSignedInDto'>;

/**
 * Checks the phone code. For the admin panel the API answers with a ticket for the second step
 * (admin/05), never with tokens.
 */
export async function verifyCode(phone: string, code: string): Promise<SecondFactor> {
  const result = await unwrap(
    api.POST('/v1/auth/otp/verify', { body: { phone, audience: 'admin', code } }),
  );
  if (!('secondFactor' in result)) throw new ApiRequestError(500, 'UNKNOWN', 'Unexpected answer');
  return result.secondFactor;
}

/** First sign-in: the authenticator secret and its QR code. */
export const setupAuthenticator = (ticket: string) =>
  unwrap(api.POST('/v1/auth/2fa/setup', { body: { ticket } }));

/**
 * The second step: an authenticator code or a recovery code. On success the access token goes in
 * the token store (memory only; keeping the session across reloads comes with admin/06).
 */
export async function finishSignIn(
  ticket: string,
  answer: { code: string } | { recoveryCode: string },
): Promise<AdminSignedIn> {
  const signedIn = await unwrap(
    'code' in answer
      ? api.POST('/v1/auth/2fa/verify', { body: { ticket, code: answer.code } })
      : api.POST('/v1/auth/2fa/recovery', {
          body: { ticket, recoveryCode: answer.recoveryCode },
        }),
  );
  tokenStore.set(signedIn.accessToken);
  return signedIn;
}

const seconds = (error: ApiRequestError) =>
  Number((error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds) || 0;

/** What to tell the person when a login step fails, and whether they need a new code. */
export function loginError(error: unknown): {
  message: string;
  needNewCode?: boolean;
  startAgain?: boolean;
} {
  if (!(error instanceof ApiRequestError)) return { message: 'Something went wrong. Try again.' };
  if (error.status === 401)
    return { message: 'This sign-in has expired. Start again.', startAgain: true };
  switch (error.code) {
    case 'OTP_INVALID': {
      const left = (error.details as { attemptsLeft?: number } | undefined)?.attemptsLeft;
      if (left === 0) return { message: 'Wrong code. Request a new one.', needNewCode: true };
      return {
        message:
          left === undefined
            ? 'Wrong code.'
            : `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
      };
    }
    case 'OTP_LOCKED':
      return { message: 'Too many wrong tries. Request a new code.', needNewCode: true };
    case 'OTP_EXPIRED':
      return { message: 'This code has expired. Request a new one.', needNewCode: true };
    case 'RATE_LIMITED': {
      const minutes = Math.ceil(seconds(error) / 60);
      return {
        message:
          minutes > 0
            ? `Too many codes requested. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
            : 'Too many codes requested. Try again later.',
      };
    }
    case 'NETWORK':
      return { message: 'Can’t reach the server. Check your connection.' };
    default:
      return { message: error.message };
  }
}
