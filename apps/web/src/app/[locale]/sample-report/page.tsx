import { qrSvg, ReportDocument } from '@carfax/report-template/document';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CoverageDisclaimer } from '@/components/CoverageDisclaimer';
import { alternates, isLocale, localePath, translator } from '@/i18n/locales';
import { loadServerConfig } from '@/lib/config';
import { SAMPLE_REPORT } from '@/lib/sample-report';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = translator(locale);
  return {
    title: t('web.meta.sampleTitle'),
    description: t('web.meta.sampleDescription'),
    alternates: alternates('/sample-report', locale),
    openGraph: {
      url: localePath(locale, '/sample-report'),
      type: 'website',
      siteName: t('web.siteName'),
      title: t('web.meta.sampleTitle'),
      description: t('web.meta.sampleDescription'),
      locale,
    },
  };
}

/**
 * A sample report for a fictional car (web/03), drawn by the same ReportDocument as the PDF and
 * the real report page (web/09), so it can't promise more than a real report shows.
 */
export default async function SampleReportPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  const url = `${loadServerConfig().NEXT_PUBLIC_SITE_URL}${localePath(locale, '/sample-report')}`;
  return (
    <div className="space-y-6">
      <p className="rounded-lg bg-warning-100 px-4 py-3 font-medium text-warning-700">
        {t('web.sample.banner')}
      </p>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <ReportDocument
          snapshot={SAMPLE_REPORT}
          locale={locale}
          verification={{ url, code: 'SAMPLE00', qrSvg: await qrSvg(url) }}
        />
      </div>
      <CoverageDisclaimer locale={locale} />
      <Link
        href={localePath(locale, '/')}
        className="inline-block rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700"
      >
        {t('web.sample.cta')}
      </Link>
    </div>
  );
}
