import Link from 'next/link';
import { type Locale, localePath, translator } from '@/i18n/locales';

/**
 * The short "what a report can't prove" note (web/04), with a link to the data notice. On the
 * sample report now; the preview (web/07) and report page (web/09) use it too.
 */
export function CoverageDisclaimer({ locale }: { locale: Locale }) {
  const t = translator(locale);
  return (
    <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
      {t('web.disclaimer.short')}{' '}
      <Link href={localePath(locale, '/how-our-data-works')} className="text-brand-600 underline">
        {t('web.disclaimer.link')}
      </Link>
    </p>
  );
}
