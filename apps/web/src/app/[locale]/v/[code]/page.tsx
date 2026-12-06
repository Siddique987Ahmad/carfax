import { messages } from '@carfax/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { VerifyCard } from '@/components/VerifyCard';
import { isLocale } from '@/i18n/locales';

type Props = { params: Promise<{ locale: string; code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: messages[locale].web.verify.metaTitle, robots: { index: false, follow: false } };
}

/**
 * Where a PDF's QR code goes (workers/07 prints `/v/<code>`; web/10): the report's summary, to
 * compare with the PDF in hand. Public and `noindex`.
 */
export default async function VerifyPage({ params }: Props) {
  const { locale, code } = await params;
  if (!isLocale(locale)) notFound();
  const texts = messages[locale].web.verify;
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">{texts.title}</h1>
      <p className="text-slate-700">{texts.intro}</p>
      <VerifyCard code={decodeURIComponent(code).trim()} texts={texts} />
    </section>
  );
}
