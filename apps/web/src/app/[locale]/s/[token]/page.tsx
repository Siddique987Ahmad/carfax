import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CoverageDisclaimer } from '@/components/CoverageDisclaimer';
import { ReportView } from '@/components/report/ReportView';
import { reportPageTexts } from '@/components/report/texts';
import { isLocale, translator } from '@/i18n/locales';

type Props = { params: Promise<{ locale: string; token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: translator(locale)('report.title'),
    robots: { index: false, follow: false },
    // The token is the key to the report: don't leak it to other sites.
    referrer: 'no-referrer',
  };
}

/**
 * A shared report (api/17, web/09): anyone with the link, no sign-in, for 30 days. Loaded in the
 * browser, since the API limits shared-link views per IP.
 */
export default async function SharedReportPage({ params }: Props) {
  const { locale, token } = await params;
  if (!isLocale(locale) || !/^[\w-]{16,64}$/.test(token)) notFound();
  return (
    <div className="space-y-6">
      <CoverageDisclaimer locale={locale} />
      <ReportView
        source={{ kind: 'shared', token }}
        locale={locale}
        texts={reportPageTexts(locale)}
      />
      <CoverageDisclaimer locale={locale} />
    </div>
  );
}
