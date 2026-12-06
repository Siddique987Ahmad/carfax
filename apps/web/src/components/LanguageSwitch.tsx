'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type Locale, localePath, splitLocale } from '@/i18n/locales';

/** The same page in the other language (web/02). Search and query strings are kept. */
export function LanguageSwitch({
  locale,
  label,
  title,
}: {
  locale: Locale;
  label: string;
  title: string;
}) {
  const [, path] = splitLocale(usePathname() ?? '/');
  const other: Locale = locale === 'ur' ? 'en' : 'ur';
  return (
    <Link
      href={localePath(other, path)}
      hrefLang={other}
      lang={other}
      title={title}
      className="text-sm underline-offset-4 hover:underline"
    >
      {label}
    </Link>
  );
}
