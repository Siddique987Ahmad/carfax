import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { LOCALE_HEADER } from '../src/i18n/locales';
import { config, proxy } from '../src/proxy';

const run = (path: string) => proxy(new NextRequest(new URL(path, 'https://example.pk')));
const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

describe('locale proxy (web/02)', () => {
  it('serves English addresses from /en without changing the URL', () => {
    const res = run('/search?q=LEA1234');
    expect(res.headers.get('x-middleware-rewrite')).toBe('https://example.pk/en/search?q=LEA1234');
    expect(forwarded(res, LOCALE_HEADER)).toBe('en');
    expect(run('/').headers.get('x-middleware-rewrite')).toBe('https://example.pk/en');
  });

  it('serves /ur pages as they are, marked Urdu', () => {
    const res = run('/ur/search');
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(forwarded(res, LOCALE_HEADER)).toBe('ur');
  });

  it('redirects /en addresses to the one English URL', () => {
    const res = run('/en/search');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://example.pk/search');
    expect(run('/en').headers.get('location')).toBe('https://example.pk/');
  });

  it("skips Next's files and anything with an extension", () => {
    const pattern = new RegExp(`^${config.matcher[0]!.replace('/(', '/(')}$`);
    expect(pattern.test('/_next/static/chunk.js')).toBe(false);
    expect(pattern.test('/robots.txt')).toBe(false);
    expect(pattern.test('/ur/search')).toBe(true);
  });
});
