import { existsSync } from 'node:fs';
import puppeteer, { type Browser } from 'puppeteer-core';

/** Where Chrome or Chromium usually is: Alpine's chromium (the image), Debian/Ubuntu, macOS. */
const CHROME_CANDIDATES = [
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

export function findChrome(configured = ''): string {
  if (configured) return configured;
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome or Chromium found for report PDFs: set CHROME_PATH');
  return found;
}

/**
 * Prints HTML to an A4 PDF with headless Chrome (workers/07). One browser per worker process,
 * started on first use and again if it crashes; each PDF gets its own page. The page can't load
 * anything from the network: the report HTML is self-contained (CSS inlined, QR as SVG).
 */
export class PdfRenderer {
  private browser: Promise<Browser> | null = null;

  constructor(private readonly chromePath = '') {}

  private launch(): Promise<Browser> {
    if (!this.browser) {
      const started = puppeteer.launch({
        executablePath: findChrome(this.chromePath),
        // --no-sandbox: the image runs as an unprivileged user without the kernel features
        // Chrome's sandbox needs; it only ever opens our own generated HTML.
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--font-render-hinting=none',
        ],
      });
      this.browser = started;
      started
        .then((b) =>
          b.on('disconnected', () => {
            if (this.browser === started) this.browser = null;
          }),
        )
        .catch(() => {
          if (this.browser === started) this.browser = null;
        });
    }
    return this.browser;
  }

  /** `footer`: HTML Chrome prints at the bottom of every page (reportPdfFooter, web/10). */
  async render(html: string, opts: { footer?: string; timeoutMs?: number } = {}): Promise<Buffer> {
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const browser = await this.launch();
    const page = await browser.newPage();
    try {
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        if (req.url().startsWith('data:')) void req.continue();
        else void req.abort();
      });
      await page.setContent(html, { waitUntil: 'load', timeout: timeoutMs });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
        timeout: timeoutMs,
        ...(opts.footer
          ? {
              displayHeaderFooter: true,
              headerTemplate: '<span></span>',
              footerTemplate: opts.footer,
            }
          : {}),
      });
      return Buffer.from(pdf);
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close() {
    const browser = this.browser;
    this.browser = null;
    if (browser) await (await browser.catch(() => null))?.close();
  }
}
