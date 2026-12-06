import { Noto_Nastaliq_Urdu } from 'next/font/google';
import { notFound } from 'next/navigation';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/auth/session';
import { AccountMenu } from '@/components/AccountMenu';
import { HeaderSearch } from '@/components/HeaderSearch';
import { accountTexts } from '@/lib/login';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { searchBoxProps } from '@/lib/search';
import { dir, isLocale, LOCALES, localePath, translator } from '@/i18n/locales';
import { loadServerConfig } from '@/lib/config';
import Link from 'next/link';
import '../globals.css';

const config = loadServerConfig();

/**
 * Nastaliq is large, so it's only used on /ur pages (web/02). `preload: false`: English pages
 * get the @font-face rule but no preload, and browsers only fetch a font a page actually uses.
 */
const nastaliq = Noto_Nastaliq_Urdu({
  subsets: ['arabic'],
  weight: ['400', '700'],
  display: 'swap',
  preload: false,
  variable: '--font-nastaliq',
});

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = translator(locale);
  return {
    metadataBase: new URL(config.NEXT_PUBLIC_SITE_URL),
    title: { default: t('web.siteName'), template: `%s · ${t('web.siteName')}` },
    description: t('web.description'),
    openGraph: { type: 'website', siteName: t('web.siteName'), locale },
    // Only the live site is indexed; staging and preview deploys never are.
    robots: config.SITE_ENV === 'production' ? undefined : { index: false, follow: false },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

/** The root layout, per language (web/01, web/02): direction, font, header and footer. */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = translator(locale);
  return (
    <html
      lang={locale}
      dir={dir(locale)}
      className={locale === 'ur' ? nastaliq.variable : undefined}
    >
      <body
        className={`flex min-h-dvh flex-col antialiased ${locale === 'ur' ? 'font-urdu leading-loose' : ''}`}
      >
        <SessionProvider>
          <header className="border-b border-slate-200">
            <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-4">
              <Link href={localePath(locale, '/')} className="font-semibold">
                {t('web.siteName')}
              </Link>
              <div className="flex items-center gap-3">
                <HeaderSearch {...searchBoxProps(locale)} />
                <AccountMenu
                  texts={accountTexts(locale)}
                  reportsHref={localePath(locale, '/account/reports')}
                />
                <LanguageSwitch
                  locale={locale}
                  label={t('web.switchTo')}
                  title={t('web.switchToLabel')}
                />
              </div>
            </div>
          </header>
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
          <footer className="border-t border-slate-200 text-sm text-slate-500">
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-6 sm:flex-row sm:justify-between">
              <p>{t('web.footer')}</p>
              <nav className="flex flex-wrap gap-x-4 gap-y-1">
                <Link href={localePath(locale, '/how-our-data-works')}>
                  {t('web.legal.dataNotice')}
                </Link>
                <Link href={localePath(locale, '/privacy')}>{t('web.legal.privacy')}</Link>
                <Link href={localePath(locale, '/terms')}>{t('web.legal.terms')}</Link>
              </nav>
            </div>
          </footer>
        </SessionProvider>
      </body>
    </html>
  );
}
