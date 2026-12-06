import type { MetadataRoute } from 'next';
import { LOCALES, localePath } from '@/i18n/locales';
import { loadServerConfig } from '@/lib/config';
import { PUBLIC_PAGES } from '@/lib/site';

/** sitemap.xml (web/03): every public page in English, with its Urdu twin as an alternate. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = loadServerConfig().NEXT_PUBLIC_SITE_URL;
  return PUBLIC_PAGES.map((path) => ({
    url: `${base}${localePath('en', path)}`,
    changeFrequency: 'weekly',
    priority: path === '/' ? 1 : 0.6,
    alternates: {
      languages: Object.fromEntries(LOCALES.map((l) => [l, `${base}${localePath(l, path)}`])),
    },
  }));
}
