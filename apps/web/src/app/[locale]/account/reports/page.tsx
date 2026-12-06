import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SignedInGate } from '@/components/SignedInGate';
import { isLocale, translator } from '@/i18n/locales';
import { loginTexts } from '@/lib/login';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: translator(locale)('web.account.reportsTitle'), robots: { index: false } };
}

/** The account menu's "My reports" (web/08): behind sign-in. The list itself is web/14. */
export default async function MyReportsPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">{t('web.account.reportsTitle')}</h1>
      <SignedInGate login={loginTexts(locale)} locale={locale} loading={t('web.preview.loading')}>
        <p className="text-slate-700">{t('web.account.reportsEmpty')}</p>
      </SignedInGate>
    </section>
  );
}
