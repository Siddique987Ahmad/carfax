import { describe, expect, it } from 'vitest';
import { alternates, localePath, splitLocale, translator } from '../src/i18n/locales';

describe('locale URLs (web/02)', () => {
  it('English has no prefix; Urdu lives under /ur', () => {
    expect(localePath('en', '/')).toBe('/');
    expect(localePath('en', '/search')).toBe('/search');
    expect(localePath('ur', '/')).toBe('/ur');
    expect(localePath('ur', 'search')).toBe('/ur/search');
  });

  it('splits public and internal paths', () => {
    expect(splitLocale('/ur/search')).toEqual(['ur', '/search']);
    expect(splitLocale('/ur')).toEqual(['ur', '/']);
    expect(splitLocale('/search')).toEqual(['en', '/search']);
    expect(splitLocale('/en/search')).toEqual(['en', '/search']);
    expect(splitLocale('/')).toEqual(['en', '/']);
    // A page that merely starts with "ur" is English.
    expect(splitLocale('/urgent')).toEqual(['en', '/urgent']);
  });

  it('hreflang alternates list every language and x-default', () => {
    expect(alternates('/search', 'ur')).toEqual({
      canonical: '/ur/search',
      languages: { en: '/search', ur: '/ur/search', 'x-default': '/search' },
    });
  });

  it('translates with the shared messages', () => {
    expect(translator('en')('web.notFound.title')).toBe('Page not found');
    expect(translator('ur')('web.notFound.title')).toBe('صفحہ نہیں ملا');
  });
});
