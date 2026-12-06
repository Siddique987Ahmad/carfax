'use client';

import { ApiRequestError, createApiClient, unwrap } from '@carfax/api-client';
import { normalisePakistanMobile } from '@carfax/shared';
import { type FormEvent, useState } from 'react';
import { useSession } from '@/auth/session';
import { track } from '@/lib/analytics';
import { publicConfig } from '@/lib/config';
import { HumanCheck } from './HumanCheck';

export interface LoginTexts {
  title: string;
  intro: string;
  phone: string;
  sendCode: string;
  /** Has {phone}. */
  codeSent: string;
  code: string;
  confirm: string;
  changeNumber: string;
  smsInstead: string;
  sending: string;
  errors: {
    phone: string;
    /** Has {left}. */
    wrongCode: string;
    expired: string;
    /** Has {minutes}. */
    tooMany: string;
    blocked: string;
    network: string;
    generic: string;
  };
}

/** The message for a failed code request or check (web/08). */
export function loginError(error: unknown, texts: LoginTexts['errors']): string {
  if (!(error instanceof ApiRequestError)) return texts.generic;
  const details = (error.details ?? {}) as { attemptsLeft?: number; retryAfterSeconds?: number };
  switch (error.code) {
    case 'NETWORK':
      return texts.network;
    case 'OTP_INVALID':
      return details.attemptsLeft
        ? texts.wrongCode.replace('{left}', String(details.attemptsLeft))
        : texts.expired;
    case 'OTP_EXPIRED':
    case 'OTP_LOCKED':
      return texts.expired;
    case 'RATE_LIMITED':
      return texts.tooMany.replace(
        '{minutes}',
        String(Math.max(1, Math.ceil((details.retryAfterSeconds ?? 60) / 60))),
      );
    case 'FORBIDDEN':
      return texts.blocked;
    default:
      return texts.generic;
  }
}

/**
 * Sign-in by phone code (web/08), shown where a buyer opens a report: phone, then the 6-digit code.
 * The same OTP endpoints as the apps, with `audience: web`; the code request needs the human check
 * (api/14). The API sets the refresh cookie; the session provider takes the access token. The
 * buyer stays on the same page, so they come back to the same car.
 */
export function LoginDialog({ texts, locale }: { texts: LoginTexts; locale: 'en' | 'ur' }) {
  const { signedIn } = useSession();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [humanToken, setHumanToken] = useState<string | null>(null);
  const [checkRound, setCheckRound] = useState(0);
  const api = () =>
    createApiClient({ baseUrl: publicConfig().NEXT_PUBLIC_API_URL, credentials: 'include' });

  async function requestCode(channel?: 'sms') {
    const normalised = normalisePakistanMobile(phone);
    if (!normalised) return setError(texts.errors.phone);
    if (!humanToken) return;
    setError(null);
    setBusy(true);
    try {
      await unwrap(
        api().POST('/v1/auth/otp/request', {
          body: {
            phone: normalised,
            audience: 'web',
            language: locale,
            ...(channel ? { channel } : {}),
          },
          headers: { 'x-turnstile-token': humanToken },
        }),
      );
      setCode('');
      // A resend by SMS is the same sign-in, not a new one.
      if (!channel) track('login_start', {});
      setStep('code');
    } catch (e) {
      setError(loginError(e, texts.errors));
    } finally {
      // A token works once.
      setHumanToken(null);
      setCheckRound((n) => n + 1);
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    const normalised = normalisePakistanMobile(phone);
    if (!normalised) return setStep('phone');
    setError(null);
    setBusy(true);
    try {
      const result = await unwrap(
        api().POST('/v1/auth/otp/verify', { body: { phone: normalised, audience: 'web', code } }),
      );
      if (!('accessToken' in result)) throw new Error('unexpected second factor');
      track('login_done', {});
      await signedIn(result);
    } catch (e) {
      setError(loginError(e, texts.errors));
      setBusy(false);
    }
  }

  const button =
    'w-full rounded-lg bg-brand-600 px-4 py-3 text-lg font-semibold text-white disabled:opacity-60';
  const alert = error && (
    <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
      {error}
    </p>
  );

  return (
    <section
      aria-labelledby="login-title"
      className="space-y-4 rounded-lg border border-slate-200 p-5"
    >
      <h2 id="login-title" className="text-xl font-semibold">
        {texts.title}
      </h2>
      {step === 'phone' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void requestCode();
          }}
          className="space-y-4"
          noValidate
        >
          <p className="text-slate-700">{texts.intro}</p>
          <label htmlFor="login-phone" className="block font-medium">
            {texts.phone}
          </label>
          <input
            id="login-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            placeholder="0300 1234567"
            maxLength={16}
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setError(null);
            }}
            className="w-full rounded-lg border border-slate-300 px-3 py-3 text-lg"
          />
          <HumanCheck key={checkRound} onToken={setHumanToken} />
          {alert}
          <button type="submit" disabled={busy || !humanToken} className={button}>
            {busy ? texts.sending : texts.sendCode}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} className="space-y-4" noValidate>
          <p className="text-slate-700">{texts.codeSent.replace('{phone}', phone)}</p>
          <label htmlFor="login-code" className="block font-medium">
            {texts.code}
          </label>
          <input
            id="login-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className="w-full rounded-lg border border-slate-300 px-3 py-3 text-center text-2xl tracking-widest"
          />
          {alert}
          <button type="submit" disabled={busy || code.length !== 6} className={button}>
            {busy ? texts.sending : texts.confirm}
          </button>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep('phone');
              }}
              className="text-brand-700 underline"
            >
              {texts.changeNumber}
            </button>
            <HumanCheck key={checkRound} onToken={setHumanToken} />
            <button
              type="button"
              disabled={busy || !humanToken}
              onClick={() => void requestCode('sms')}
              className="text-brand-700 underline disabled:opacity-60"
            >
              {texts.smsInstead}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
