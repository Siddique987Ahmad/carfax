import type { Locale } from '@carfax/i18n';
import { t } from '@carfax/i18n';
import type { ReportSnapshot } from '@carfax/shared';
import QRCode from 'qrcode';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReportDocument } from './ReportDocument';
import { REPORT_CSS } from './report-css';

/** The QR code for a URL, as an SVG that scales to its box. */
export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * The whole report as one HTML document with its CSS inlined (no network needed), for printing
 * to PDF (workers/07). The report page (web/09) renders <ReportDocument> itself.
 */
export async function renderReportHtml(
  snapshot: ReportSnapshot,
  opts: { locale: Locale; verifyUrl: string; verifyCode: string },
): Promise<string> {
  const body = renderToStaticMarkup(
    <ReportDocument
      snapshot={snapshot}
      locale={opts.locale}
      verification={{
        url: opts.verifyUrl,
        code: opts.verifyCode,
        qrSvg: await qrSvg(opts.verifyUrl),
      }}
    />,
  );
  const title = escapeHtml(t(opts.locale, 'report.title'));
  return `<!DOCTYPE html><html lang="${opts.locale}"><head><meta charset="utf-8"><title>${title}</title><style>${REPORT_CSS}</style></head><body>${body}</body></html>`;
}
