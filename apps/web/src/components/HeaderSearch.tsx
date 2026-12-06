'use client';

import { usePathname } from 'next/navigation';
import { splitLocale } from '@/i18n/locales';
import { SearchBox, type SearchBoxTexts } from './SearchBox';

/** The compact search box in the header (web/06), left out on the landing page, which has the big one. */
export function HeaderSearch(props: { texts: SearchBoxTexts; action: string; localise: string }) {
  const [, path] = splitLocale(usePathname() ?? '/');
  if (path === '/') return null;
  return <SearchBox {...props} compact />;
}
