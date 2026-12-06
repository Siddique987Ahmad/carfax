import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import {
  DEFAULT_LOCALE,
  dir,
  isLocale,
  localePath,
  LOCALE_HEADER,
  translator,
} from '@/i18n/locales';
import './globals.css';

export const metadata: Metadata = { title: 'Page not found' };

/**
 * The 404 page for any address the site doesn't have (web/02). The root layout lives under
 * [locale], so Next renders this page on its own (experimental.globalNotFound); the proxy tells it
 * the visitor's language. Plain system fonts: no Nastaliq download for a 404.
 */
export default async function GlobalNotFound() {
  const header = (await headers()).get(LOCALE_HEADER) ?? '';
  const locale = isLocale(header) ? header : DEFAULT_LOCALE;
  const t = translator(locale);
  return (
    <html lang={locale} dir={dir(locale)}>
      <body className="antialiased">
        <main className="mx-auto w-full max-w-5xl space-y-2 px-4 py-16">
          <h1 className="text-xl font-semibold">{t('web.notFound.title')}</h1>
          <Link href={localePath(locale, '/')} className="text-brand-600 underline">
            {t('web.notFound.back')}
          </Link>
        </main>
      </body>
    </html>
  );
}
