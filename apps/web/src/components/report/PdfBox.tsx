'use client';

import { type Schema, unwrap } from '@carfax/api-client';
import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/auth/session';
import { track } from '@/lib/analytics';
import { fill, type ReportPageTexts } from './texts';

type View = Schema<'ReportViewDto'>;

/** How often to ask again while the PDF is being made, and for how long. */
export const PDF_POLL_MS = 5000;
const MAX_POLLS = 36;

/**
 * The PDF and its verification code (web/10). The PDF is made by the workers after the report
 * (workers/07); until then this says "preparing" and asks again. The download link is signed for
 * 5 minutes (api/17), so each click asks the API for a fresh one rather than reusing the first.
 */
export function PdfBox({
  orderId,
  initial,
  texts,
  verifyPath,
}: {
  orderId: string;
  initial: View;
  texts: ReportPageTexts;
  /** The locale's '/v/' prefix; the code is added. */
  verifyPath: string;
}) {
  const { api } = useSession();
  const [view, setView] = useState(initial);
  const [polls, setPolls] = useState(0);
  const [busy, setBusy] = useState(false);

  const fetchView = useCallback(
    () => unwrap(api.GET('/v1/reports/{orderId}', { params: { path: { orderId } } })),
    [api, orderId],
  );

  const making = view.pdf.status === 'making';
  useEffect(() => {
    if (!making || polls >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      void fetchView()
        .then(setView)
        .catch(() => {})
        .finally(() => setPolls((n) => n + 1));
    }, PDF_POLL_MS);
    return () => clearTimeout(timer);
  }, [making, polls, fetchView]);

  async function download() {
    setBusy(true);
    try {
      const fresh = await fetchView();
      setView(fresh);
      if (fresh.pdf.url) {
        track('pdf_download', {});
        window.location.assign(fresh.pdf.url);
      }
    } finally {
      setBusy(false);
    }
  }

  const verifyUrl = view.verifyCode
    ? `${typeof window === 'undefined' ? '' : window.location.origin}${verifyPath}${view.verifyCode}`
    : null;
  // The link sits wherever {url} is in the sentence (mid-sentence in Urdu).
  const [before, after] = fill(texts.verifyLine, {
    code: `\u2066${view.verifyCode ?? ''}\u2069`,
  }).split('{url}');

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-4">
      <h2 className="font-semibold">{texts.pdfTitle}</h2>
      {view.pdf.status === 'ready' ? (
        <button
          type="button"
          onClick={() => void download()}
          disabled={busy}
          className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white disabled:opacity-60"
        >
          {texts.download}
        </button>
      ) : (
        <p role="status" className="text-slate-700">
          {view.pdf.status === 'failed' ? texts.pdfFailed : texts.pdfMaking}
        </p>
      )}
      {view.verifyCode && verifyUrl && (
        <p className="text-sm text-slate-600">
          {before}
          <a href={verifyUrl} className="break-all text-brand-700 underline" dir="ltr">
            {verifyUrl}
          </a>
          {after}
        </p>
      )}
    </section>
  );
}
