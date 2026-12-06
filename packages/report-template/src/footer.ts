import { type Locale, t } from '@carfax/i18n';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The footer Chrome prints on every PDF page (web/10): the verification code and "Page 2 / 3", so
 * a page swapped in from another report shows a different code. Chrome fills the `pageNumber` and
 * `totalPages` spans; the template must carry its own font size (it doesn't see the page's CSS).
 */
export function reportPdfFooter(locale: Locale, verifyCode: string): string {
  const code = escape(t(locale, 'report.verifyCode', { code: verifyCode }));
  const page = escape(t(locale, 'report.page'));
  const dir = locale === 'ur' ? 'rtl' : 'ltr';
  return `<div dir="${dir}" style="width:100%;font-size:8px;color:#4b5563;padding:0 12mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>${code}</span><span>${page} <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
}
