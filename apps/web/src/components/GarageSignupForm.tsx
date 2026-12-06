'use client';

import { ApiRequestError, createApiClient, unwrap } from '@carfax/api-client';
import {
  type City,
  GARAGE_SPECIALTIES,
  GarageApplicationSchema,
  type GarageSpecialty,
} from '@carfax/shared';
import { type FormEvent, useState } from 'react';
import { HumanCheck } from './HumanCheck';
import { publicConfig } from '@/lib/config';

/** The texts the form shows, already translated by the page (keeps the dictionaries off the phone). */
export interface GarageSignupTexts {
  ownerName: string;
  phone: string;
  phoneHint: string;
  garageName: string;
  city: string;
  cityChoose: string;
  area: string;
  areaHint: string;
  specialties: string;
  specialtiesHint: string;
  sendCode: string;
  codeTitle: string;
  codeSent: string;
  code: string;
  confirm: string;
  changeNumber: string;
  sending: string;
  thanksTitle: string;
  thanksText: string;
  playStore: string;
  errors: Record<
    'invalid' | 'alreadyApplied' | 'wrongCode' | 'tooMany' | 'network' | 'generic',
    string
  >;
  cityNames: Record<City, string>;
  specialtyNames: Record<GarageSpecialty, string>;
}

type Step = 'form' | 'code' | 'done';
type Fields = Record<'ownerName' | 'phone' | 'garageName' | 'city' | 'area', string>;

/** Which message an API failure shows. */
export function errorMessage(error: unknown, texts: GarageSignupTexts['errors']): string {
  if (!(error instanceof ApiRequestError)) return texts.generic;
  if (error.status === 0) return texts.network;
  if (error.status === 409) return texts.alreadyApplied;
  if (error.status === 429) return texts.tooMany;
  if (error.status === 400 || error.status === 401) return texts.wrongCode;
  return texts.generic;
}

/**
 * The garage sign-up form (web/05): fill in, get a login code on the phone, apply. Signing in with
 * the code proves the phone is the applicant's, which stops fake applications; the API then
 * refuses a second application from the same phone.
 */
export function GarageSignupForm({
  texts,
  cities,
  locale,
}: {
  texts: GarageSignupTexts;
  cities: readonly City[];
  locale: 'en' | 'ur';
}) {
  const config = publicConfig();
  const [step, setStep] = useState<Step>('form');
  const [fields, setFields] = useState<Fields>({
    ownerName: '',
    phone: '',
    garageName: '',
    city: '',
    area: '',
  });
  const [specialties, setSpecialties] = useState<GarageSpecialty[]>([]);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [humanToken, setHumanToken] = useState<string | null>(null);
  // A token works once: a new check after each code request.
  const [checkRound, setCheckRound] = useState(0);
  const parsed = () => GarageApplicationSchema.safeParse({ ...fields, specialties });

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const result = parsed();
    if (!result.success) {
      setInvalid(new Set(result.error.issues.map((i) => String(i.path[0]))));
      setError(texts.errors.invalid);
      return;
    }
    setInvalid(new Set());
    if (!humanToken) return;
    setBusy(true);
    try {
      await unwrap(
        createApiClient({ baseUrl: config.NEXT_PUBLIC_API_URL }).POST('/v1/auth/otp/request', {
          body: { phone: result.data.phone, audience: 'web', language: locale },
          headers: { 'x-turnstile-token': humanToken },
        }),
      );
      setStep('code');
    } catch (e) {
      setError(errorMessage(e, texts.errors));
      setHumanToken(null);
      setCheckRound((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function apply(event: FormEvent) {
    event.preventDefault();
    const result = parsed();
    if (!result.success) return setStep('form');
    setError(null);
    setBusy(true);
    try {
      const signedIn = await unwrap(
        createApiClient({ baseUrl: config.NEXT_PUBLIC_API_URL }).POST('/v1/auth/otp/verify', {
          body: { phone: result.data.phone, audience: 'web', code },
        }),
      );
      if (!('accessToken' in signedIn)) throw new Error('unexpected second factor');
      const authed = createApiClient({
        baseUrl: config.NEXT_PUBLIC_API_URL,
        getToken: () => signedIn.accessToken,
      });
      await unwrap(authed.POST('/v1/garage/applications', { body: result.data }));
      setStep('done');
    } catch (e) {
      setError(errorMessage(e, texts.errors));
    } finally {
      setBusy(false);
    }
  }

  const field = (name: keyof Fields) => ({
    id: name,
    name,
    value: fields[name],
    'aria-invalid': invalid.has(name) || undefined,
    onChange: (e: { target: { value: string } }) =>
      setFields((f) => ({ ...f, [name]: e.target.value })),
    className: `w-full rounded-lg border px-3 py-3 text-lg focus:border-brand-600 focus:outline-none ${
      invalid.has(name) ? 'border-red-600' : 'border-slate-300'
    }`,
  });
  const label = 'block font-medium text-slate-800';
  const button =
    'w-full rounded-lg bg-brand-600 px-4 py-3 text-lg font-semibold text-white disabled:opacity-60';
  const alert = error && (
    <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
      {error}
    </p>
  );

  if (step === 'done')
    return (
      <div role="status" className="space-y-4 rounded-lg bg-brand-50 p-6">
        <h2 className="text-2xl font-semibold text-brand-700">{texts.thanksTitle}</h2>
        <p className="text-slate-800">{texts.thanksText}</p>
        {config.NEXT_PUBLIC_GARAGE_APP_URL && (
          <a
            href={config.NEXT_PUBLIC_GARAGE_APP_URL}
            className="inline-block font-semibold text-brand-700 underline"
          >
            {texts.playStore}
          </a>
        )}
      </div>
    );

  if (step === 'code')
    return (
      <form onSubmit={apply} className="space-y-4" noValidate>
        <h2 className="text-xl font-semibold">{texts.codeTitle}</h2>
        <p className="text-slate-700">{texts.codeSent.replace('{phone}', fields.phone)}</p>
        <label htmlFor="code" className={label}>
          {texts.code}
        </label>
        <input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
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
        <button
          type="button"
          onClick={() => {
            setError(null);
            setCode('');
            setStep('form');
          }}
          className="w-full text-brand-700 underline"
        >
          {texts.changeNumber}
        </button>
      </form>
    );

  return (
    <form onSubmit={requestCode} className="space-y-4" noValidate>
      <div className="space-y-1">
        <label htmlFor="ownerName" className={label}>
          {texts.ownerName}
        </label>
        <input {...field('ownerName')} autoComplete="name" maxLength={80} />
      </div>
      <div className="space-y-1">
        <label htmlFor="phone" className={label}>
          {texts.phone}
        </label>
        <input
          {...field('phone')}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          dir="ltr"
          placeholder={texts.phoneHint}
          maxLength={16}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="garageName" className={label}>
          {texts.garageName}
        </label>
        <input {...field('garageName')} autoComplete="organization" maxLength={80} />
      </div>
      <div className="space-y-1">
        <label htmlFor="city" className={label}>
          {texts.city}
        </label>
        <select {...field('city')}>
          <option value="">{texts.cityChoose}</option>
          {cities.map((c) => (
            <option key={c} value={c}>
              {texts.cityNames[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor="area" className={label}>
          {texts.area}
        </label>
        <input {...field('area')} placeholder={texts.areaHint} maxLength={120} />
      </div>
      <fieldset
        className={`space-y-2 rounded-lg border p-3 ${
          invalid.has('specialties') ? 'border-red-600' : 'border-slate-300'
        }`}
      >
        <legend className="px-1 font-medium text-slate-800">{texts.specialties}</legend>
        <p className="text-sm text-slate-500">{texts.specialtiesHint}</p>
        <div className="grid grid-cols-2 gap-2">
          {GARAGE_SPECIALTIES.map((s) => (
            <label key={s} className="flex items-center gap-2 py-1">
              <input
                type="checkbox"
                name="specialties"
                value={s}
                checked={specialties.includes(s)}
                onChange={(e) =>
                  setSpecialties((list) =>
                    e.target.checked ? [...list, s] : list.filter((x) => x !== s),
                  )
                }
                className="size-5"
              />
              {texts.specialtyNames[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <HumanCheck key={checkRound} onToken={setHumanToken} />
      {alert}
      <button type="submit" disabled={busy || !humanToken} className={button}>
        {busy ? texts.sending : texts.sendCode}
      </button>
    </form>
  );
}
