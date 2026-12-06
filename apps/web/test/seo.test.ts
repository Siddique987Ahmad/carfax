import { ReportSnapshotSchema } from '@carfax/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';
import { SAMPLE_REPORT } from '../src/lib/sample-report';

const site = (env: 'staging' | 'production') => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.pk');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://example.pk');
  vi.stubEnv('SITE_ENV', env);
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '0x4AAA');
};
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('SEO basics (web/03)', () => {
  it('robots: staging and previews are closed; production is open with the sitemap', () => {
    site('staging');
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    site('production');
    expect(robots()).toMatchObject({
      rules: { userAgent: '*', allow: '/' },
      sitemap: 'https://example.pk/sitemap.xml',
    });
  });

  it('sitemap: every public page in English, with its Urdu twin', () => {
    site('production');
    const entries = sitemap();
    expect(entries.map((e) => e.url)).toEqual([
      'https://example.pk/',
      'https://example.pk/sample-report',
      'https://example.pk/garages',
    ]);
    expect(entries[1]!.alternates?.languages).toEqual({
      en: 'https://example.pk/sample-report',
      ur: 'https://example.pk/ur/sample-report',
    });
  });

  it('the sample report is a valid report whose summary matches its records', () => {
    const r = ReportSnapshotSchema.parse(SAMPLE_REPORT);
    expect(r.summary.records).toBe(r.services.length);
    expect(r.summary.rollbacks).toBe(r.rollbacks.length);
    expect(r.summary.bodyWork).toBe(r.services.filter((s) => s.bodyWork).length);
    expect(r.summary.lastOdometerKm).toBe(r.mileage.at(-1)!.km);
  });
});
