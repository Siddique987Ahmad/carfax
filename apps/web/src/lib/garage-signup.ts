import { CITIES, GARAGE_SPECIALTIES } from '@carfax/shared';
import type { GarageSignupTexts } from '@/components/GarageSignupForm';
import { type Locale, translator } from '@/i18n/locales';

const TEXT_KEYS = [
  'ownerName',
  'phone',
  'phoneHint',
  'garageName',
  'city',
  'cityChoose',
  'area',
  'areaHint',
  'specialties',
  'specialtiesHint',
  'sendCode',
  'codeTitle',
  'codeSent',
  'code',
  'confirm',
  'changeNumber',
  'sending',
  'thanksTitle',
  'thanksText',
  'playStore',
] as const;
const ERROR_KEYS = [
  'invalid',
  'alreadyApplied',
  'wrongCode',
  'tooMany',
  'network',
  'generic',
] as const;

/** Only the strings the form needs go to the browser, not the whole dictionary. */
export function signupTexts(locale: Locale): GarageSignupTexts {
  const t = translator(locale);
  return {
    ...(Object.fromEntries(TEXT_KEYS.map((k) => [k, t(`web.garages.${k}`)])) as Record<
      (typeof TEXT_KEYS)[number],
      string
    >),
    // {phone} is filled in by the form.
    codeSent: t('web.garages.codeSent', { phone: '{phone}' }),
    errors: Object.fromEntries(
      ERROR_KEYS.map((k) => [k, t(`web.garages.errors.${k}`)]),
    ) as GarageSignupTexts['errors'],
    cityNames: Object.fromEntries(
      CITIES.map((c) => [c, t(`web.cities.${c}`)]),
    ) as GarageSignupTexts['cityNames'],
    specialtyNames: Object.fromEntries(
      GARAGE_SPECIALTIES.map((s) => [s, t(`web.garages.specialty.${s}`)]),
    ) as GarageSignupTexts['specialtyNames'],
  };
}
