import { SAMPLE_REPORT_SNAPSHOT } from '@carfax/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider, SIGNED_IN_HINT } from '@/auth/session';
import { OrderButton } from '@/components/report/OrderButton';
import { POLL_MS, ReportView } from '@/components/report/ReportView';
import { shareLink } from '@/components/report/ShareBox';
import { reportPageTexts } from '@/components/report/texts';

const push = vi.fn();
const track = vi.fn();
vi.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => track(...a) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

type Handler = (req: Request, body: unknown) => { status: number; body?: unknown };
const calls: { method: string; path: string; body: unknown }[] = [];
let routes: Record<string, Handler> = {};

const ORDER = '11111111-1111-4111-8111-111111111111';
const me = { id: crypto.randomUUID(), phone: '+923001234567', name: null, roles: [], garages: [] };
const view = (status: string, report: unknown = null) => ({
  orderId: ORDER,
  status,
  pdf: { status: 'making', url: null },
  report,
  verifyCode: null,
  limits: 'Only partner workshops.',
});

beforeEach(() => {
  calls.length = 0;
  push.mockReset();
  track.mockReset();
  localStorage.setItem(SIGNED_IN_HINT, '1');
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://site.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (req: Request) => {
      const path = new URL(req.url).pathname;
      const text = await req.clone().text();
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ method: req.method, path, body });
      const base: Record<string, Handler> = {
        'POST /v1/auth/refresh': () => ({
          status: 200,
          body: { accessToken: 'a', expiresIn: 900 },
        }),
        'GET /v1/auth/me': () => ({ status: 200, body: me }),
        [`GET /v1/reports/${ORDER}/survey`]: () => ({
          status: 200,
          body: { ask: false, pricePkr: 1000, answer: null },
        }),
      };
      const handler = routes[`${req.method} ${path}`] ?? base[`${req.method} ${path}`];
      const res = handler
        ? handler(req, body)
        : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
      return res.body === undefined
        ? new Response(null, { status: res.status })
        : Response.json(res.body, { status: res.status });
    }),
  );
});
afterEach(() => {
  cleanup();
  routes = {};
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const texts = reportPageTexts('en');
/** The fixture with a mileage drop added, like a seeded rolled-back car. */
const DROPPED = {
  ...SAMPLE_REPORT_SNAPSHOT,
  summary: { ...SAMPLE_REPORT_SNAPSHOT.summary, rollbacks: 1 },
  rollbacks: [
    {
      date: SAMPLE_REPORT_SNAPSHOT.mileage.at(-1)!.date,
      km: SAMPLE_REPORT_SNAPSHOT.mileage.at(-1)!.km,
      previousDate: SAMPLE_REPORT_SNAPSHOT.mileage[0]!.date,
      previousKm: SAMPLE_REPORT_SNAPSHOT.mileage.at(-1)!.km + 10_000,
    },
  ],
};
const own = () =>
  render(
    <SessionProvider>
      <ReportView source={{ kind: 'order', orderId: ORDER }} locale="en" texts={texts} />
    </SessionProvider>,
  );

describe('report page (web/09)', () => {
  it('waits while the report is built, then shows it with the rollback warning first', async () => {
    let n = 0;
    routes[`GET /v1/reports/${ORDER}`] = () => {
      n += 1;
      return { status: 200, body: n === 1 ? view('building') : view('ready', DROPPED) };
    };
    const { container } = own();
    await screen.findByText(texts.building, {}, { timeout: 2000 });
    await screen.findByText('Mileage warnings', { selector: 'h2' }, { timeout: POLL_MS + 3000 });
    const html = container.innerHTML;
    expect(html.indexOf('Mileage warnings')).toBeLessThan(
      html.indexOf('Service and repair records'),
    );
    expect(screen.getByTestId('mileage-chart')).toBeTruthy();
    expect(screen.getByText('Only partner workshops.')).toBeTruthy();
    // No phone number, customer or photo in what the page shows.
    expect(html).not.toMatch(/\+92|03\d{2}[\s-]?\d{7}|<img/);
  }, 15_000);

  it("someone else's order is 'not found'; a shared link that expired says so", async () => {
    own();
    await screen.findByText(texts.missing);
    cleanup();
    render(
      <SessionProvider>
        <ReportView source={{ kind: 'shared', token: 'x'.repeat(32) }} locale="en" texts={texts} />
      </SessionProvider>,
    );
    await screen.findByText(texts.sharedExpired);
  });

  it('a shared link shows the report without sign-in, and no share or survey', async () => {
    localStorage.clear();
    routes[`GET /v1/public/reports/${'t'.repeat(32)}`] = () => ({
      status: 200,
      body: view('ready', SAMPLE_REPORT_SNAPSHOT),
    });
    render(
      <SessionProvider>
        <ReportView source={{ kind: 'shared', token: 't'.repeat(32) }} locale="en" texts={texts} />
      </SessionProvider>,
    );
    await screen.findByText(texts.sharedBy);
    expect(screen.queryByText(texts.shareTitle)).toBeNull();
    expect(calls.some((c) => c.path.includes('/survey'))).toBe(false);
  });

  it('the pilot survey asks once and thanks', async () => {
    routes[`GET /v1/reports/${ORDER}`] = () => ({
      status: 200,
      body: view('ready', SAMPLE_REPORT_SNAPSHOT),
    });
    routes[`GET /v1/reports/${ORDER}/survey`] = () => ({
      status: 200,
      body: { ask: true, pricePkr: 1000, answer: null },
    });
    routes[`POST /v1/reports/${ORDER}/survey`] = (_r, body) => ({
      status: 200,
      body: { ask: true, pricePkr: 1000, answer: (body as { answer: string }).answer },
    });
    own();
    await screen.findByText('Would you have paid Rs 1,000 for this report?', {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Maybe' }));
    await screen.findByText(texts.surveyThanks);
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/survey'))!.body).toEqual({
      answer: 'maybe',
    });
    expect(track.mock.calls).toEqual([
      ['report_open', { shared: false }],
      ['survey_answer', { answer: 'maybe', pricePkr: 1000 }],
    ]);
  });

  it('sharing makes a link on this site, in the sharer language, with WhatsApp', async () => {
    expect(shareLink('https://carfax.pk/s/abc', 'http://localhost:3001', '/ur')).toBe(
      'http://localhost:3001/ur/s/abc',
    );
    routes[`GET /v1/reports/${ORDER}`] = () => ({
      status: 200,
      body: view('ready', SAMPLE_REPORT_SNAPSHOT),
    });
    routes[`POST /v1/reports/${ORDER}/share`] = () => ({
      status: 201,
      body: { token: 'abc', url: 'https://carfax.pk/s/abc', expiresAt: '2027-01-05T00:00:00Z' },
    });
    own();
    fireEvent.click(await screen.findByRole('button', { name: 'Send on WhatsApp' }));
    const wa = await screen.findByRole('link', { name: 'Send on WhatsApp' });
    expect(wa.getAttribute('href')).toBe(
      `https://wa.me/?text=${encodeURIComponent(`Car history report: ${window.location.origin}/s/abc`)}`,
    );
  });

  it('ordering by the searched number opens the report; over the free limit it says so', async () => {
    routes['POST /v1/reports/orders'] = () => ({
      status: 201,
      body: { id: ORDER, needsPayment: false },
    });
    render(
      <SessionProvider>
        <OrderButton number="LEA1234" locale="ur" texts={texts} reportPath="/ur/reports/" />
      </SessionProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: texts.getFree }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/ur/reports/${ORDER}`));
    expect(calls.find((c) => c.path === '/v1/reports/orders')!.body).toEqual({
      number: 'LEA1234',
      locale: 'ur',
      payWith: 'price',
    });

    cleanup();
    routes['POST /v1/reports/orders'] = () => ({
      status: 429,
      body: { error: { code: 'RATE_LIMITED', message: 'x' } },
    });
    render(
      <SessionProvider>
        <OrderButton number="LEA1234" locale="en" texts={texts} reportPath="/reports/" />
      </SessionProvider>,
    );
    act(() => fireEvent.click(screen.getByRole('button', { name: texts.getFree })));
    expect((await screen.findByRole('alert')).textContent).toBe(texts.freeLimit);
  });
});
