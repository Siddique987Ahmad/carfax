import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewCard } from '@/components/PreviewCard';
import { previewTexts } from '@/lib/preview';

const calls: Request[] = [];
function answer(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (req: Request) => {
      calls.push(req);
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://site.test');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const card = (locale: 'en' | 'ur' = 'en') =>
  render(
    <PreviewCard
      query="LEA1234"
      kind="plate"
      texts={previewTexts(locale)}
      coveredCities="Lahore"
      reportHref="/check/LEA1234/report"
      garagesHref="/garages"
    />,
  );

describe('free preview (web/07)', () => {
  it('asks the API from the browser and shows make, model, year and a range only', async () => {
    answer(200, {
      query: 'LEA1234',
      found: true,
      car: { make: 'Toyota', model: 'Corolla', year: 2015 },
      records: '3-5',
      latestRecordYear: 2024,
    });
    const { container } = card();
    await screen.findByText('Toyota Corolla 2015');
    expect(calls[0]!.url).toBe('http://api.test/v1/public/search?q=LEA1234');
    const text = container.textContent ?? '';
    expect(text).toContain('Records: 3 to 5');
    // No exact count, no record dates, no cities: those are the report.
    expect(text).not.toMatch(/2024|Lahore/);
    expect(screen.getByRole('link', { name: 'Open the full report' })).toHaveProperty(
      'pathname',
      '/check/LEA1234/report',
    );
  });

  it('says "no records" plainly, with the covered cities and the garage sign-up', async () => {
    answer(200, {
      query: 'LEA1234',
      found: false,
      car: null,
      records: null,
      latestRecordYear: null,
    });
    const { container } = card();
    await screen.findByText('No records yet');
    expect(container.textContent).toContain("doesn't mean the car is clean");
    expect(container.textContent).toContain('Lahore');
    expect(screen.getByRole('link', { name: 'Workshops join here' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open the full report' })).toBeNull();
  });

  it('runs the human check when the API asks, then searches again with the token', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (req: Request) => {
        calls.push(req);
        n += 1;
        return n === 1
          ? Response.json(
              { error: { code: 'FORBIDDEN', message: 'x', details: { reason: 'human_check' } } },
              { status: 403 },
            )
          : Response.json({ query: 'LEA1234', found: false, car: null, records: null });
      }),
    );
    card();
    // No site key in tests: the placeholder token is handed over at once.
    await screen.findByText('No records yet');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.headers.get('x-turnstile-token')).toBe('local-development');
  });

  it('over the hourly limit it says when to try again, in Urdu too', async () => {
    answer(429, {
      error: { code: 'RATE_LIMITED', message: 'x', details: { retryAfterSeconds: 600 } },
    });
    card('ur');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('10 منٹ'));
  });

  it('a network failure offers a retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    card();
    await screen.findByRole('button', { name: 'Try again' });
  });
});
