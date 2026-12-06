import type { City } from '@carfax/shared';
import { LEGAL_DOCUMENTS } from '@/content/legal';

/**
 * Cities where partner workshops log jobs (web/03). Shown on the landing page so a "no records"
 * result doesn't feel like a trick. Add a city when its first garages go live.
 */
export const COVERED_CITIES: City[] = ['Lahore'];

/**
 * Public pages for the sitemap, without a locale prefix. Add each new public page here. Legal
 * pages join once their lawyer's review is recorded (web/04).
 */
export const PUBLIC_PAGES: string[] = [
  '/',
  '/sample-report',
  '/garages',
  ...LEGAL_DOCUMENTS.filter((d) => d.reviewedOn).map((d) => d.slug),
];
