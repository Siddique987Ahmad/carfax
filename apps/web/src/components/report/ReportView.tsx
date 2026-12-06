'use client';

import { ApiRequestError, createApiClient, type Schema, unwrap } from '@carfax/api-client';
import { ReportDocument } from '@carfax/report-template/document';
import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/auth/session';
import { track } from '@/lib/analytics';
import { publicConfig } from '@/lib/config';
import { PdfBox } from './PdfBox';
import { ShareBox } from './ShareBox';
import { SurveyBox } from './SurveyBox';
import type { ReportPageTexts } from './texts';

type View = Schema<'ReportViewDto'>;
type State =
  { kind: 'loading' } | { kind: 'view'; view: View } | { kind: 'missing' } | { kind: 'failed' };

/** How often to ask again while the report is being built, and for how long. */
export const POLL_MS = 3000;
const MAX_POLLS = 60;

export type ReportSource = { kind: 'order'; orderId: string } | { kind: 'shared'; token: string };

/**
 * A report, loaded in the browser (web/09): the buyer's own (signed in, with sharing and the pilot
 * survey) or a shared link (no sign-in). Both come from the API, whose per-IP limits need the
 * buyer's own browser. Asks again every 3 seconds while the report is being built. Drawn by the
 * same ReportDocument as the PDF.
 */
export function ReportView({
  source,
  locale,
  texts,
}: {
  source: ReportSource;
  locale: 'en' | 'ur';
  texts: ReportPageTexts;
}) {
  const { api } = useSession();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async (): Promise<State> => {
    try {
      const view =
        source.kind === 'order'
          ? await unwrap(
              api.GET('/v1/reports/{orderId}', { params: { path: { orderId: source.orderId } } }),
            )
          : await unwrap(
              createApiClient({ baseUrl: publicConfig().NEXT_PUBLIC_API_URL }).GET(
                '/v1/public/reports/{shareToken}',
                { params: { path: { shareToken: source.token } } },
              ),
            );
      return { kind: 'view', view };
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 404) return { kind: 'missing' };
      return { kind: 'failed' };
    }
  }, [api, source]);

  useEffect(() => {
    let current = true;
    void load().then((next) => current && setState(next));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  // Counted once, when a ready report is first shown.
  const ready =
    state.kind === 'view' && state.view.status === 'ready' && Boolean(state.view.report);
  useEffect(() => {
    if (ready) track('report_open', { shared: source.kind === 'shared' });
  }, [ready, source.kind]);

  // While building, ask again.
  const building = state.kind === 'view' && state.view.status === 'building';
  useEffect(() => {
    if (!building || attempt >= MAX_POLLS) return;
    const timer = setTimeout(() => setAttempt((n) => n + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [building, attempt]);

  const notice = (text: string, tone = 'border-slate-200') => (
    <p role="status" className={`rounded-lg border p-5 ${tone}`}>
      {text}
    </p>
  );

  if (state.kind === 'loading') return notice(texts.loading);
  if (state.kind === 'missing')
    return notice(source.kind === 'shared' ? texts.sharedExpired : texts.missing);
  if (state.kind === 'failed' || (building && attempt >= MAX_POLLS))
    return (
      <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-5">
        <p>{texts.failed}</p>
        <button
          type="button"
          onClick={() => {
            setState({ kind: 'loading' });
            setAttempt(0);
          }}
          className="font-semibold underline"
        >
          {texts.retry}
        </button>
      </div>
    );

  const { view } = state;
  if (view.status === 'building') return notice(texts.building);
  if (view.status === 'awaiting_payment') return notice(texts.awaitingPayment);
  if (view.status === 'cancelled' || !view.report) return notice(texts.cancelled);

  return (
    <div className="space-y-6">
      {source.kind === 'shared' && <p className="text-sm text-slate-600">{texts.sharedBy}</p>}
      <div className="-mx-4 overflow-x-auto sm:mx-0">
        <ReportDocument snapshot={view.report} locale={locale} />
      </div>
      <section className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
        <h2 className="font-semibold">{texts.limits}</h2>
        <p className="mt-1">{view.limits}</p>
      </section>
      {source.kind === 'order' && (
        <>
          <PdfBox
            orderId={source.orderId}
            initial={view}
            texts={texts}
            verifyPath={locale === 'en' ? '/v/' : `/${locale}/v/`}
          />
          <SurveyBox orderId={source.orderId} texts={texts} />
          <ShareBox
            orderId={source.orderId}
            texts={texts}
            localePrefix={locale === 'en' ? '' : `/${locale}`}
          />
        </>
      )}
    </div>
  );
}
