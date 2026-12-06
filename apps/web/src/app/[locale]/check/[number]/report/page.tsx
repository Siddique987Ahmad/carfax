import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isLocale, localePath, translator } from '@/i18n/locales';

type Props = { params: Promise<{ locale: string; number: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: translator(locale)('web.check.reportSoonTitle'),
    robots: { index: false, follow: false },
  };
}

/**
 * Where "Open the full report" goes (web/07). A placeholder: web/08 asks the buyer to sign in here,
 * and web/09 and web/13 show and sell the report.
 */
export default async function ReportPlaceholderPage({ params }: Props) {
  const { locale, number } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">{t('web.check.reportSoonTitle')}</h1>
      <p className="text-slate-700">{t('web.check.reportSoonText')}</p>
      <div className="flex flex-wrap gap-4">
        <Link href={localePath(locale, '/sample-report')} className="text-brand-600 underline">
          {t('web.hero.sampleLink')}
        </Link>
        <Link href={localePath(locale, `/check/${number}`)} className="text-brand-600 underline">
          {t('web.check.title', { number: decodeURIComponent(number) })}
        </Link>
      </div>
    </section>
  );
}
