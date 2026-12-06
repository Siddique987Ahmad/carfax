import type { MessageKey } from '@carfax/i18n';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SearchBox } from '@/components/SearchBox';
import { alternates, isLocale, type Locale, localePath, translator } from '@/i18n/locales';
import { searchBoxProps } from '@/lib/search';
import { COVERED_CITIES } from '@/lib/site';

type Props = { params: Promise<{ locale: string }> };

const FAQ = [1, 2, 3, 4, 5] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = translator(locale);
  return {
    title: { absolute: t('web.meta.homeTitle') },
    description: t('web.meta.homeDescription'),
    alternates: alternates('/', locale),
    openGraph: {
      url: localePath(locale, '/'),
      type: 'website',
      siteName: t('web.siteName'),
      title: t('web.meta.homeTitle'),
      description: t('web.meta.homeDescription'),
      locale,
    },
  };
}

/**
 * The landing page (web/03): the search box first, then the two fears, what's in a report, how
 * it works, where we have records, who else it's for, and questions. All server-rendered text.
 */
export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  return (
    <div className="space-y-14">
      <section className="space-y-5">
        <h1 className="text-3xl leading-tight font-bold sm:text-4xl">{t('web.hero.title')}</h1>
        <p className="max-w-2xl text-lg text-slate-600">{t('web.hero.lead')}</p>
        <div className="max-w-xl">
          <SearchBox {...searchBoxProps(locale)} />
        </div>
        <Link
          href={localePath(locale, '/sample-report')}
          className="inline-block text-brand-600 underline"
        >
          {t('web.hero.sampleLink')}
        </Link>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">{t('web.fears.title')}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Card title={t('web.fears.mileageTitle')} text={t('web.fears.mileageText')} />
          <Card title={t('web.fears.accidentTitle')} text={t('web.fears.accidentText')} />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">{t('web.whatsIn.title')}</h2>
        <ul className="list-disc space-y-1 ps-5 text-slate-700">
          {(['mileage', 'rollbacks', 'bodyWork', 'services', 'privacy'] as const).map((k) => (
            <li key={k}>{t(`web.whatsIn.${k}`)}</li>
          ))}
        </ul>
        <Link
          href={localePath(locale, '/sample-report')}
          className="inline-block text-brand-600 underline"
        >
          {t('web.hero.sampleLink')}
        </Link>
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">{t('web.steps.title')}</h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {(['search', 'preview', 'report'] as const).map((k, i) => (
            <li key={k} className="rounded-lg border border-slate-200 p-4">
              <span className="block text-2xl font-bold text-brand-600">{i + 1}</span>
              {t(`web.steps.${k}`)}
            </li>
          ))}
        </ol>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">{t('web.coverage.title')}</h2>
        <p className="text-slate-700">{t('web.coverage.text')}</p>
        <ul className="flex flex-wrap gap-2">
          {COVERED_CITIES.map((city) => (
            <li
              key={city}
              className="rounded-full bg-brand-50 px-3 py-1 font-medium text-brand-700"
            >
              {t(`web.cities.${city}`)}
            </li>
          ))}
        </ul>
        <p className="text-sm text-slate-500">{t('web.coverage.note')}</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Card title={t('web.audiences.garagesTitle')} text={t('web.audiences.garagesText')}>
          <Link
            href={localePath(locale, '/garages')}
            className="mt-3 inline-block font-semibold text-brand-700 underline"
          >
            {t('web.audiences.garagesLink')}
          </Link>
        </Card>
        <Card title={t('web.audiences.dealersTitle')} text={t('web.audiences.dealersText')} />
      </section>

      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">{t('web.faq.title')}</h2>
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {FAQ.map((n) => (
            <details key={n} className="group p-4">
              <summary className="cursor-pointer font-medium">{t(`web.faq.q${n}`)}</summary>
              <p className="mt-2 text-slate-700">{t(`web.faq.a${n}`)}</p>
            </details>
          ))}
        </div>
        <FaqJsonLd locale={locale} />
      </section>
    </div>
  );
}

function Card({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-200 p-5">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-2 text-slate-700">{text}</p>
      {children}
    </div>
  );
}

/** FAQ structured data (schema.org FAQPage), from the same texts as the visible questions. */
function FaqJsonLd({ locale }: { locale: Locale }) {
  const t = translator(locale);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: FAQ.map((n) => ({
      '@type': 'Question',
      name: t(`web.faq.q${n}` as MessageKey),
      acceptedAnswer: { '@type': 'Answer', text: t(`web.faq.a${n}` as MessageKey) },
    })),
  };
  return (
    <script
      type="application/ld+json"
      // Our own static texts; `<` is escaped so the JSON can't close the script tag.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
