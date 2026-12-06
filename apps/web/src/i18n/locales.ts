import { dir, LOCALES, type Locale, type MessageKey, t as translate } from '@carfax/i18n';

export { dir, LOCALES, type Locale };

/** English has no prefix; Urdu pages live under /ur (web/02). */
export const DEFAULT_LOCALE: Locale = 'en';

/** Set by the proxy on every page request, for code that gets no route params (not-found). */
export const LOCALE_HEADER = 'x-carfax-locale';

export const isLocale = (value: string): value is Locale =>
  (LOCALES as readonly string[]).includes(value);

/**
 * The public URL of a page in a locale: localePath('ur', '/search') is '/ur/search' and
 * localePath('en', '/search') is '/search'. `path` is the page without any locale prefix.
 */
export function localePath(locale: Locale, path: string): string {
  const clean = path === '' || path === '/' ? '' : path.startsWith('/') ? path : `/${path}`;
  if (locale === DEFAULT_LOCALE) return clean || '/';
  return `/${locale}${clean}`;
}

/**
 * Splits a URL into its locale and the page path: '/ur/search' → ['ur', '/search']. Also takes
 * the internal English path ('/en/search', what the server renders after the proxy's rewrite).
 */
export function splitLocale(pathname: string): [Locale, string] {
  const [, first, ...rest] = pathname.split('/');
  if (first && isLocale(first)) return [first, `/${rest.join('/')}`];
  return [DEFAULT_LOCALE, pathname || '/'];
}

/** A translator for one locale, with the type-checked keys from @carfax/i18n. */
export const translator =
  (locale: Locale) => (key: MessageKey, params?: Record<string, string | number>) =>
    translate(locale, key, params);

/** `alternates` for page metadata: the page in each language, plus x-default (hreflang). */
export function alternates(path: string, locale: Locale) {
  return {
    canonical: localePath(locale, path),
    languages: {
      ...Object.fromEntries(LOCALES.map((l) => [l, localePath(l, path)])),
      'x-default': localePath(DEFAULT_LOCALE, path),
    },
  };
}
