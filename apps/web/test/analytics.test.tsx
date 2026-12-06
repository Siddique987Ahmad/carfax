import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewCard } from '@/components/PreviewCard';
import { previewTexts } from '@/lib/preview';
import { scrubText, scrubUrl } from '@/lib/scrub';
import { scrubEvent } from '@/lib/sentry-options';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://site.test');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://ph.test/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Anything that looks like a plate, chassis number, phone, uuid or token. */
const IDENTIFIER = /LEA|NZE|\+92|03\d{2}\d{7}|[0-9a-f]{8}-[0-9a-f]{4}|[A-Z]{2,3}-?\d{3,4}/;

type Sent = {
  url: string;
  init: RequestInit;
  body: Record<string, unknown> & {
    event?: string;
    properties?: Record<string, unknown>;
    distinct_id?: string;
  };
};
/** A fetch that answers the API's search and records what went to PostHog. */
function stubFetch() {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('https://ph.test')) {
        sent.push({ url, init: init!, body: JSON.parse(String(init!.body)) });
        return new Response('{}');
      }
      return Response.json({
        query: 'LEA1234',
        found: true,
        car: { make: 'Toyota', model: 'Corolla', year: 2015 },
        records: '3-5',
        latestRecordYear: 2024,
      });
    }),
  );
  return sent;
}

describe('analytics (web/11)', () => {
  it('a search sends search and preview_view once, with no plate in them', async () => {
    window.history.replaceState(null, '', '/ur/check/LEA1234?type=plate');
    const sent = stubFetch();
    render(
      <PreviewCard
        query="LEA1234"
        kind="plate"
        texts={previewTexts('en')}
        coveredCities="Lahore"
        reportHref="/check/LEA1234/report"
        garagesHref="/garages"
      />,
    );
    await screen.findByText('Toyota Corolla 2015');
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((s) => [s.body.event, s.body.properties])).toEqual([
      ['search', expect.objectContaining({ kind: 'plate', found: true, records: '3-5' })],
      ['preview_view', expect.objectContaining({ records: '3-5' })],
    ]);
    // The random visitor id and the time are not identifiers of the car or buyer.
    expect(JSON.stringify(sent.map((s) => [s.body.event, s.body.properties]))).not.toMatch(
      IDENTIFIER,
    );
    window.history.replaceState(null, '', '/');
  });

  it('events go to PostHog without cookies, anonymously, with a scrubbed URL', async () => {
    window.history.replaceState(null, '', '/reports/11111111-1111-4111-8111-111111111111?x=1');
    const sent = stubFetch();
    const { track } = await import('@/lib/analytics');
    track('report_open', { shared: false });
    track('pdf_download', {});
    const [first, second] = sent;
    expect(first!.url).toBe('https://ph.test/i/v0/e/');
    expect(first!.init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit' });
    expect(first!.body).toMatchObject({
      api_key: 'phc_test',
      event: 'report_open',
      properties: {
        shared: false,
        $current_url: 'http://localhost:3000/reports/:id',
        $process_person_profile: false,
      },
    });
    // One random id for the page visit, kept in memory only.
    expect(first!.body.distinct_id).toBe(second!.body.distinct_id);
    expect(document.cookie).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
    window.history.replaceState(null, '', '/');
  });

  it('without a key nothing is sent, and a failed send never throws', async () => {
    const { track } = await import('@/lib/analytics');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    const sent = stubFetch();
    track('login_done', {});
    expect(sent).toHaveLength(0);
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    expect(() => track('login_done', {})).not.toThrow();
  });
});

describe('scrubbing (web/11)', () => {
  it('removes plates, order ids, tokens, codes, queries and phone numbers from URLs', () => {
    expect(scrubUrl('https://carfax.pk/check/LEA1234')).toBe('https://carfax.pk/check/:number');
    expect(scrubUrl('/ur/reports/11111111-1111-4111-8111-111111111111')).toBe('/ur/reports/:id');
    expect(scrubUrl('/s/abcDEF123_-xyz/')).toBe('/s/:token/');
    expect(scrubUrl('/b/tok123456789012345')).toBe('/b/:token');
    expect(scrubUrl('/v/K7Q2M9XD')).toBe('/v/:code');
    expect(scrubUrl('/search?q=lea-1234')).toBe('/search');
    expect(scrubText('Phone 0300-1234567 or +92 300 1234567')).toBe('Phone [phone] or [phone]');
  });

  it('error reports lose request data, and keep no plate or phone', () => {
    const event = scrubEvent({
      type: undefined,
      message: 'Failed for 03001234567',
      exception: { values: [{ value: 'Bad number +923001234567' }] },
      request: {
        url: 'https://carfax.pk/check/LEA1234?type=plate',
        data: { phone: '03001234567' },
        cookies: { carfax_refresh: 'x' },
        query_string: 'q=LEA1234',
        headers: { authorization: 'Bearer x' },
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/check/LEA1234', to: '/s/tokenabcdefghij' } },
      ],
      transaction: '/reports/11111111-1111-4111-8111-111111111111',
    });
    expect(JSON.stringify(event)).not.toMatch(/LEA1234|03001234567|\+923001234567|Bearer|tokenabc/);
    expect(event.request).toEqual({ url: 'https://carfax.pk/check/:number' });
  });
});
