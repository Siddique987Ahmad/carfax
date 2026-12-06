'use client';

import { ApiRequestError, unwrap } from '@carfax/api-client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSession } from '@/auth/session';
import type { ReportPageTexts } from './texts';

/**
 * "Get the full report, free" (web/09): orders by the searched number (the website never sees car
 * ids) and opens the report page. Paid cities are web/13.
 */
export function OrderButton({
  number,
  locale,
  texts,
  reportPath,
}: {
  number: string;
  locale: 'en' | 'ur';
  texts: ReportPageTexts;
  /** The locale's '/reports/' prefix; the order id is added. */
  reportPath: string;
}) {
  const { api } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function order() {
    setBusy(true);
    setMessage(null);
    try {
      const created = await unwrap(
        api.POST('/v1/reports/orders', { body: { number, locale, payWith: 'price' } }),
      );
      if (created.needsPayment) {
        setMessage(texts.needsPayment);
        setBusy(false);
        return;
      }
      router.push(`${reportPath}${created.id}`);
    } catch (e) {
      const status = e instanceof ApiRequestError ? e.status : 0;
      setMessage(status === 429 ? texts.freeLimit : status === 404 ? texts.notFound : texts.failed);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => void order()}
        disabled={busy}
        className="w-full rounded-lg bg-brand-600 px-5 py-3 text-lg font-semibold text-white disabled:opacity-60"
      >
        {busy ? texts.ordering : texts.getFree}
      </button>
      <p className="text-sm text-slate-600">{texts.getFreeNote}</p>
      {message && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">
          {message}
        </p>
      )}
    </div>
  );
}
