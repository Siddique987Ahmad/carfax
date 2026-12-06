import type { PreviewTexts } from '@/components/PreviewCard';
import { type Locale, translator } from '@/i18n/locales';

const KEYS = [
  'loading',
  'found',
  'unknownCar',
  'open',
  'openNote',
  'none',
  'noneText',
  'noneCities',
  'askMechanic',
  'askMechanicLink',
  'humanCheck',
  'failed',
  'retry',
] as const;

/** The preview card's strings for one locale (web/07); placeholders are filled by the card. */
export function previewTexts(locale: Locale): PreviewTexts {
  const t = translator(locale);
  return {
    ...(Object.fromEntries(KEYS.map((k) => [k, t(`web.preview.${k}`)])) as Record<
      (typeof KEYS)[number],
      string
    >),
    records: t('web.preview.records', { range: '{range}' }),
    tooMany: t('web.preview.tooMany', { minutes: '{minutes}' }),
    range: {
      '1-2': t('web.preview.range.1-2'),
      '3-5': t('web.preview.range.3-5'),
      '6+': t('web.preview.range.6+'),
    },
  };
}
