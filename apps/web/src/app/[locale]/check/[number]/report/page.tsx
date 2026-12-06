import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OrderButton } from '@/components/report/OrderButton';
import { reportPageTexts } from '@/components/report/texts';
import { SignedInGate } from '@/components/SignedInGate';
import { isLocale, localePath, translator } from '@/i18n/locales';
import { loginTexts } from '@/lib/login';

type Props = { params: Promise<{ locale: string; number: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: translator(locale)('web.login.title'),
    robots: { index: false, follow: false },
  };
}

/**
 * Where "Open the full report" goes (web/07). The buyer signs in here (web/08) and stays on this
 * URL, so they come back to the same car, then orders the report (free in the pilot, web/09) and
 * goes to /reports/<orderId>. Paid cities are web/13.
 */
export default async function ReportPlaceholderPage({ params }: Props) {
  const { locale, number } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  const back = (
    <Link href={localePath(locale, `/check/${number}`)} className="text-brand-600 underline">
      {t('web.check.title', { number: decodeURIComponent(number) })}
    </Link>
  );
  return (
    <section className="max-w-xl space-y-4">
      {back}
      <SignedInGate login={loginTexts(locale)} locale={locale} loading={t('web.preview.loading')}>
        <OrderButton
          number={decodeURIComponent(number)}
          locale={locale}
          texts={reportPageTexts(locale)}
          reportPath={localePath(locale, '/reports/')}
        />
      </SignedInGate>
    </section>
  );
}
