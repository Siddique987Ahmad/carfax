'use client';

import { unwrap } from '@carfax/api-client';
import { useState } from 'react';
import { useSession } from '@/auth/session';
import { fill, type ReportPageTexts } from './texts';

/**
 * Turns the API's share link into one on this site, in the sharer's language: the API answers
 * with its PUBLIC_WEB_URL, but on previews and locally the site's own origin is right.
 */
export function shareLink(apiUrl: string, origin: string, localePrefix: string): string {
  return `${origin}${localePrefix}${new URL(apiUrl, origin).pathname}`;
}

/**
 * Share the report (web/09): makes a 30-day link (a new one replaces the old), then the phone's
 * share sheet if it has one, copy, or WhatsApp.
 */
export function ShareBox({
  orderId,
  texts,
  localePrefix,
}: {
  orderId: string;
  texts: ReportPageTexts;
  /** '' or '/ur'. */
  localePrefix: string;
}) {
  const { api } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function makeLink(): Promise<string | null> {
    if (url) return url;
    setBusy(true);
    setFailed(false);
    try {
      const made = await unwrap(
        api.POST('/v1/reports/{orderId}/share', { params: { path: { orderId } } }),
      );
      const link = shareLink(made.url, window.location.origin, localePrefix);
      setUrl(link);
      return link;
    } catch {
      setFailed(true);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    const link = await makeLink();
    if (!link) return;
    if (navigator.share) {
      await navigator
        .share({ url: link, text: fill(texts.shareText, { url: link }) })
        .catch(() => {});
      return;
    }
    await navigator.clipboard?.writeText(link).catch(() => {});
    setCopied(true);
  }

  const whatsapp = url
    ? `https://wa.me/?text=${encodeURIComponent(fill(texts.shareText, { url }))}`
    : null;

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-4">
      <h2 className="font-semibold">{texts.shareTitle}</h2>
      <p className="text-sm text-slate-600">{texts.shareNote}</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void share()}
          disabled={busy}
          className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white disabled:opacity-60"
        >
          {copied ? texts.copied : texts.share}
        </button>
        {whatsapp ? (
          <a
            href={whatsapp}
            className="rounded-lg border border-brand-600 px-4 py-2 font-semibold text-brand-700"
          >
            {texts.whatsapp}
          </a>
        ) : (
          <button
            type="button"
            onClick={() => void makeLink()}
            disabled={busy}
            className="rounded-lg border border-brand-600 px-4 py-2 font-semibold text-brand-700 disabled:opacity-60"
          >
            {texts.whatsapp}
          </button>
        )}
      </div>
      {url && (
        <p className="break-all text-sm" dir="ltr">
          {url}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-red-700">
          {texts.failed}
        </p>
      )}
    </section>
  );
}
