import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CoverageDisclaimer } from '@/components/CoverageDisclaimer';
import { ReportView } from '@/components/report/ReportView';
import { reportPageTexts } from '@/components/report/texts';
import { SignedInGate } from '@/components/SignedInGate';
import { isLocale, translator } from '@/i18n/locales';
import { loginTexts } from '@/lib/login';

type Props = { params: Promise<{ locale: string; orderId: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: translator(locale)('report.title'),
    robots: { index: false, follow: false },
  };
}

/**
 * The buyer's report (web/09). Private: the page has no data of its own; the browser loads the
 * report from the API after sign-in, and the API shows it only to the buyer who ordered it.
 * The coverage disclaimer sits at the top and the bottom (web/04).
 */
export default async function ReportPage({ params }: Props) {
  const { locale, orderId } = await params;
  if (!isLocale(locale) || !UUID.test(orderId)) notFound();
  const t = translator(locale);
  return (
    <div className="space-y-6">
      <CoverageDisclaimer locale={locale} />
      <SignedInGate login={loginTexts(locale)} locale={locale} loading={t('web.preview.loading')}>
        <ReportView
          source={{ kind: 'order', orderId }}
          locale={locale}
          texts={reportPageTexts(locale)}
        />
      </SignedInGate>
      <CoverageDisclaimer locale={locale} />
    </div>
  );
}
