import { messages } from '@carfax/i18n';
import { SAMPLE_REPORT_SNAPSHOT } from '@carfax/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider, SIGNED_IN_HINT } from '@/auth/session';
import { PDF_POLL_MS, PdfBox } from '@/components/report/PdfBox';
import { reportPageTexts } from '@/components/report/texts';
import { VerifyCard } from '@/components/VerifyCard';

const ORDER = '22222222-2222-4222-8222-222222222222';
const me = { id: crypto.randomUUID(), phone: '+923001234567', name: null, roles: [], garages: [] };
const view = (pdf: { status: string; url: string | null }, verifyCode: string | null) => ({
  orderId: ORDER,
  status: 'ready',
  pdf,
  report: SAMPLE_REPORT_SNAPSHOT,
  verifyCode,
  limits: 'x',
});
let reportAnswers: unknown[] = [];
let verifyAnswer: { status: number; body: unknown } = { status: 404, body: {} };
const seen: string[] = [];

beforeEach(() => {
  seen.length = 0;
  localStorage.setItem(SIGNED_IN_HINT, '1');
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://site.test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (req: Request) => {
      const path = new URL(req.url).pathname;
      seen.push(path);
      if (path === '/v1/auth/refresh') return Response.json({ accessToken: 'a', expiresIn: 900 });
      if (path === '/v1/auth/me') return Response.json(me);
      if (path === `/v1/reports/${ORDER}`) return Response.json(reportAnswers.shift());
      if (path.startsWith('/v1/public/verify/'))
        return Response.json(verifyAnswer.body, { status: verifyAnswer.status });
      return Response.json({}, { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const texts = reportPageTexts('en');
const box = (initial: ReturnType<typeof view>, locale: 'en' | 'ur' = 'en') =>
  render(
    <SessionProvider>
      <PdfBox
        orderId={ORDER}
        initial={initial as never}
        texts={reportPageTexts(locale)}
        verifyPath={locale === 'en' ? '/v/' : '/ur/v/'}
      />
    </SessionProvider>,
  );

describe('PDF download (web/10)', () => {
  it('says "preparing" and asks again until the PDF is ready, then shows the code and link', async () => {
    reportAnswers = [view({ status: 'ready', url: 'https://s3/pdf?sig=1' }, 'K7Q2M9XD')];
    box(view({ status: 'making', url: null }, null));
    expect(screen.getByRole('status').textContent).toBe(texts.pdfMaking);
    await screen.findByRole('button', { name: 'Download PDF' }, { timeout: PDF_POLL_MS + 2000 });
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(`${window.location.origin}/v/K7Q2M9XD`);
    expect(link.parentElement!.textContent).toContain('Verification code ⁦K7Q2M9XD⁩');
  }, 15_000);

  it('each download asks for a fresh 5-minute link', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign, origin: 'http://site.test' });
    reportAnswers = [view({ status: 'ready', url: 'https://s3/pdf?sig=fresh' }, 'K7Q2M9XD')];
    box(view({ status: 'ready', url: 'https://s3/pdf?sig=old' }, 'K7Q2M9XD'));
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://s3/pdf?sig=fresh'));
  });

  it('a failed PDF says so; in Urdu the link sits inside the sentence', async () => {
    box(view({ status: 'failed', url: null }, 'K7Q2M9XD'), 'ur');
    expect(screen.getByRole('status').textContent).toBe(reportPageTexts('ur').pdfFailed);
    const sentence = screen.getByRole('link').parentElement!.textContent!;
    expect(sentence.indexOf('/ur/v/K7Q2M9XD')).toBeLessThan(sentence.indexOf('پر چیک'));
  });
});

describe('verification page (web/10)', () => {
  const v = messages.en.web.verify;
  const summary = {
    code: 'K7Q2M9XD',
    withdrawn: false,
    builtAt: '2026-12-05T07:00:00.000Z',
    car: { make: 'Toyota', model: 'Corolla', year: 2018 },
    regNo: 'LEA1234',
    chassisLast4: '4567',
    records: 6,
    firstDate: '2024-01-01',
    lastDate: '2026-11-10',
    lastOdometerKm: 105_180,
    rollbacks: 2,
    bodyWork: 0,
    underReview: 0,
  };

  it('shows what to compare with the PDF: car, date, records, latest reading, warnings', async () => {
    verifyAnswer = { status: 200, body: summary };
    const { container } = render(<VerifyCard code="k7q2m9xd" texts={v} />);
    await screen.findByText(v.genuine);
    const text = container.textContent!;
    for (const s of ['Toyota Corolla 2018', 'LEA1234', '2026-12-05', '105,180 km', '6'])
      expect(text).toContain(s);
    expect(seen).toContain('/v1/public/verify/k7q2m9xd');
  });

  it('an edited PDF disagrees: a changed reading is not what the page shows', async () => {
    verifyAnswer = { status: 200, body: summary };
    const { container } = render(<VerifyCard code="K7Q2M9XD" texts={v} />);
    await screen.findByText(v.genuine);
    // Someone turned the PDF's 105,180 km into 65,180 km.
    expect(container.textContent).not.toContain('65,180 km');
  });

  it('withdrawn, unknown and rate-limited codes say so', async () => {
    verifyAnswer = { status: 200, body: { ...summary, withdrawn: true } };
    render(<VerifyCard code="K7Q2M9XD" texts={v} />);
    await screen.findByText(v.withdrawn);
    cleanup();
    verifyAnswer = { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
    render(<VerifyCard code="ZZZZ9999" texts={v} />);
    await screen.findByText(v.missing);
    cleanup();
    verifyAnswer = { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'x' } } };
    render(<VerifyCard code="ZZZZ9999" texts={v} />);
    await screen.findByText(v.tooMany);
  });
});
