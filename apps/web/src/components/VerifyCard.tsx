'use client';

import { ApiRequestError, createApiClient, type Schema, unwrap } from '@carfax/api-client';
import type { Messages } from '@carfax/i18n';
import { useEffect, useState } from 'react';
import { publicConfig } from '@/lib/config';

type Summary = Schema<'VerifyDto'>;
export type VerifyTexts = Messages['web']['verify'];
type State =
  | { kind: 'loading' }
  | { kind: 'found'; summary: Summary }
  | { kind: 'missing' | 'too-many' | 'failed' };

const num = (n: number) => n.toLocaleString('en-PK');

/**
 * What a PDF's QR code opens (web/10): the report's summary from the API, to compare with the PDF.
 * Loaded in the browser, since the API limits checks per IP (guessing codes). Never the report.
 */
export function VerifyCard({ code, texts }: { code: string; texts: VerifyTexts }) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let current = true;
    const api = createApiClient({ baseUrl: publicConfig().NEXT_PUBLIC_API_URL });
    unwrap(api.GET('/v1/public/verify/{code}', { params: { path: { code } } }))
      .then((summary) => current && setState({ kind: 'found', summary }))
      .catch((e) => {
        if (!current) return;
        const status = e instanceof ApiRequestError ? e.status : 0;
        setState({ kind: status === 404 ? 'missing' : status === 429 ? 'too-many' : 'failed' });
      });
    return () => {
      current = false;
    };
  }, [code]);

  if (state.kind === 'loading') return <p role="status">{texts.loading}</p>;
  if (state.kind !== 'found')
    return (
      <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-5 text-red-900">
        {state.kind === 'missing'
          ? texts.missing
          : state.kind === 'too-many'
            ? texts.tooMany
            : texts.failed}
      </p>
    );

  const s = state.summary;
  const rows: [string, string, boolean?][] = [
    [texts.code, s.code, true],
    [texts.car, [s.car.make, s.car.model, s.car.year].filter(Boolean).join(' ') || '—'],
    [texts.plate, s.regNo ?? '—', true],
    [texts.chassis, s.chassisLast4 ? `…${s.chassisLast4}` : '—', true],
    [texts.built, s.builtAt.slice(0, 10), true],
    [texts.records, num(s.records), true],
    [texts.firstRecord, s.firstDate ?? '—', true],
    [texts.lastRecord, s.lastDate ?? '—', true],
    [texts.lastReading, s.lastOdometerKm === null ? '—' : `${num(s.lastOdometerKm)} km`, true],
    [texts.rollbacks, s.rollbacks ? num(s.rollbacks) : texts.none],
    [texts.bodyWork, s.bodyWork ? num(s.bodyWork) : texts.none],
    [texts.underReview, s.underReview ? num(s.underReview) : texts.none],
  ];
  return (
    <div className="space-y-4">
      <p
        role="status"
        className={`rounded-lg p-4 font-semibold ${
          s.withdrawn ? 'bg-red-50 text-red-800' : 'bg-brand-50 text-brand-700'
        }`}
      >
        {s.withdrawn ? texts.withdrawn : texts.genuine}
      </p>
      <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200">
        {rows.map(([label, value, ltr]) => (
          <div key={label} className="flex justify-between gap-4 px-4 py-2">
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-semibold">{ltr ? <bdi>{value}</bdi> : value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-slate-600">{texts.note}</p>
    </div>
  );
}
