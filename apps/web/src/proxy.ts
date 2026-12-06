import { type NextRequest, NextResponse } from 'next/server';
import { DEFAULT_LOCALE, LOCALE_HEADER } from './i18n/locales';

/**
 * Locale routing (web/02). Pages live under app/[locale], but English URLs have no prefix:
 * `/search` is served by `/en/search` (a rewrite, so the address bar keeps `/search`), and
 * `/en/search` redirects to `/search` so each page has one English URL. `/ur/...` is served as is.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  if (pathname === '/ur' || pathname.startsWith('/ur/')) {
    headers.set(LOCALE_HEADER, 'ur');
    return NextResponse.next({ request: { headers } });
  }
  if (pathname === `/${DEFAULT_LOCALE}` || pathname.startsWith(`/${DEFAULT_LOCALE}/`)) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.slice(DEFAULT_LOCALE.length + 1) || '/';
    return NextResponse.redirect(url, 308);
  }
  const url = request.nextUrl.clone();
  url.pathname = `/${DEFAULT_LOCALE}${pathname === '/' ? '' : pathname}`;
  url.search = search;
  headers.set(LOCALE_HEADER, DEFAULT_LOCALE);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  // Not for Next's own files, anything with a file extension (icons, robots.txt, images), or the
  // generated share images (`/en/opengraph-image`): link previews must not hit a redirect.
  matcher: ['/((?!_next/|.*\\.[a-zA-Z0-9]+$|[a-z]{2}/(?:.*/)?opengraph-image).*)'],
};
