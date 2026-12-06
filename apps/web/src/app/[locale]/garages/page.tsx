import { CITIES } from '@carfax/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { GarageSignupForm } from '@/components/GarageSignupForm';
import { alternates, isLocale, localePath, translator } from '@/i18n/locales';
import { signupTexts } from '@/lib/garage-signup';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = translator(locale);
  return {
    title: t('web.garages.meta.title'),
    description: t('web.garages.meta.description'),
    alternates: alternates('/garages', locale),
    openGraph: {
      url: localePath(locale, '/garages'),
      type: 'website',
      siteName: t('web.siteName'),
      title: t('web.garages.meta.title'),
      description: t('web.garages.meta.description'),
      locale,
    },
  };
}

const BENEFITS = [1, 2, 3] as const;

/**
 * The workshop sign-up page (web/05). Leads with what the garage gains (customers coming back,
 * bills on WhatsApp, free), then a short form. No images, so it loads fast on a cheap phone.
 */
export default async function GaragesPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h1 className="text-3xl font-bold">{t('web.garages.heading')}</h1>
        <p className="text-lg text-slate-700">{t('web.garages.intro')}</p>
      </section>

      <ul className="grid gap-4 sm:grid-cols-3">
        {BENEFITS.map((n) => (
          <li key={n} className="rounded-lg border border-slate-200 p-5">
            <h2 className="font-semibold">{t(`web.garages.benefit${n}Title`)}</h2>
            <p className="mt-2 text-slate-700">{t(`web.garages.benefit${n}Text`)}</p>
          </li>
        ))}
      </ul>

      <section className="max-w-md space-y-4" aria-labelledby="join">
        <h2 id="join" className="text-2xl font-semibold">
          {t('web.garages.formTitle')}
        </h2>
        <p className="text-slate-700">{t('web.garages.formIntro')}</p>
        <GarageSignupForm texts={signupTexts(locale)} cities={CITIES} locale={locale} />
      </section>
    </div>
  );
}
