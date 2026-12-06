'use client';

import { ApiRequestError, createApiClient, unwrap } from '@carfax/api-client';
import { useCallback, useEffect, useState } from 'react';
import { track } from '@/lib/analytics';
import { publicConfig } from '@/lib/config';
import { HumanCheck } from './HumanCheck';

export type RecordsRange = '1-2' | '3-5' | '6+';

export interface PreviewResult {
  query: string;
  found: boolean;
  car: { make: string | null; model: string | null; year: number | null } | null;
  records: RecordsRange | null;
}

export interface PreviewTexts {
  loading: string;
  found: string;
  /** Has {range}. */
  records: string;
  range: Record<RecordsRange, string>;
  unknownCar: string;
  open: string;
  openNote: string;
  none: string;
  noneText: string;
  noneCities: string;
  askMechanic: string;
  askMechanicLink: string;
  humanCheck: string;
  /** Has {minutes}. */
  tooMany: string;
  failed: string;
  retry: string;
}

type State =
  | { kind: 'loading' }
  | { kind: 'result'; result: PreviewResult }
  | { kind: 'human-check' }
  | { kind: 'too-many'; minutes: number }
  | { kind: 'failed' };

/** What a failed search means for the buyer (web/07). */
export function stateForError(error: unknown): State {
  if (error instanceof ApiRequestError) {
    const details = (error.details ?? {}) as { reason?: string; retryAfterSeconds?: number };
    if (error.status === 403 && details.reason === 'human_check') return { kind: 'human-check' };
    if (error.status === 429)
      return {
        kind: 'too-many',
        minutes: Math.max(1, Math.ceil((details.retryAfterSeconds ?? 60) / 60)),
      };
  }
  return { kind: 'failed' };
}

/** One search, as the state to show. */
async function search(query: string, token?: string): Promise<State> {
  try {
    const api = createApiClient({ baseUrl: publicConfig().NEXT_PUBLIC_API_URL });
    const result = await unwrap(
      api.GET('/v1/public/search', {
        params: { query: { q: query } },
        ...(token ? { headers: { 'x-turnstile-token': token } } : {}),
      }),
    );
    return { kind: 'result', result };
  } catch (error) {
    return stateForError(error);
  }
}

/**
 * The car's one-line description, e.g. "Toyota Corolla 2015". Only make, model and year: no dates,
 * cities or mileage, which are the report.
 */
export function carTitle(car: PreviewResult['car'], unknown: string): string {
  const parts = [car?.make, car?.model, car?.year].filter(Boolean);
  return parts.length ? parts.join(' ') : unknown;
}

/**
 * The free preview (web/07). Called from the buyer's browser, not the website's server: the API
 * limits searches per IP, and the human check needs the buyer's browser. The API logs each search.
 */
export function PreviewCard({
  query,
  kind,
  texts,
  coveredCities,
  reportHref,
  garagesHref,
}: {
  query: string;
  /** Plate or chassis, for analytics only (the number itself is never sent). */
  kind: 'plate' | 'chassis';
  texts: PreviewTexts;
  /** Already joined for the language, e.g. 'Lahore, Karachi'. */
  coveredCities: string;
  reportHref: string;
  garagesHref: string;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const show = useCallback(
    (next: State) => {
      if (next.kind === 'result') {
        const { found, records } = next.result;
        track('search', { kind, found, records });
        if (found && records) track('preview_view', { records });
      }
      setState(next);
    },
    [kind],
  );

  const load = useCallback(
    (token?: string) => {
      setState({ kind: 'loading' });
      void search(query, token).then(show);
    },
    [query, show],
  );

  useEffect(() => {
    let current = true;
    void search(query).then((next) => current && show(next));
    return () => {
      current = false;
    };
  }, [query, show]);

  const box = 'space-y-3 rounded-lg border p-5';

  switch (state.kind) {
    case 'loading':
      return (
        <div className={`${box} border-slate-200`} aria-busy="true">
          <p className="text-slate-600">{texts.loading}</p>
        </div>
      );
    case 'human-check':
      return (
        <div className={`${box} border-slate-200`}>
          <p>{texts.humanCheck}</p>
          <HumanCheck onToken={(token) => token && load(token)} />
        </div>
      );
    case 'too-many':
      return (
        <p role="alert" className={`${box} border-amber-300 bg-amber-50`}>
          {texts.tooMany.replace('{minutes}', String(state.minutes))}
        </p>
      );
    case 'failed':
      return (
        <div role="alert" className={`${box} border-red-200 bg-red-50`}>
          <p>{texts.failed}</p>
          <button type="button" onClick={() => load()} className="font-semibold underline">
            {texts.retry}
          </button>
        </div>
      );
  }

  const { result } = state;
  if (!result.found || !result.records)
    return (
      <div className={`${box} border-slate-200`}>
        <h2 className="text-xl font-semibold">{texts.none}</h2>
        <p className="text-slate-700">{texts.noneText}</p>
        <p className="text-sm text-slate-600">
          {texts.noneCities} {coveredCities}
        </p>
        <p className="text-sm text-slate-600">
          {texts.askMechanic}{' '}
          <a href={garagesHref} className="text-brand-600 underline">
            {texts.askMechanicLink}
          </a>
        </p>
      </div>
    );

  return (
    <div className={`${box} border-brand-200 bg-brand-50`}>
      <p className="font-medium text-brand-700">{texts.found}</p>
      <h2 className="text-2xl font-semibold" dir="auto">
        {carTitle(result.car, texts.unknownCar)}
      </h2>
      <p className="text-slate-800">
        {texts.records.replace('{range}', texts.range[result.records])}
      </p>
      <a
        href={reportHref}
        className="inline-block rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700"
      >
        {texts.open}
      </a>
      <p className="text-sm text-slate-600">{texts.openNote}</p>
    </div>
  );
}
