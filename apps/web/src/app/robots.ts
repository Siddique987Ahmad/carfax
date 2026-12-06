import type { MetadataRoute } from 'next';
import { loadServerConfig } from '@/lib/config';

/** robots.txt (web/03): only the live site is crawled; staging and previews are closed. */
export default function robots(): MetadataRoute.Robots {
  const config = loadServerConfig();
  if (config.SITE_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/search', '/ur/search'] },
    sitemap: `${config.NEXT_PUBLIC_SITE_URL}/sitemap.xml`,
  };
}
