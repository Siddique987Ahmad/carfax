'use client';

import { type Schema, unwrap } from '@carfax/api-client';
import { SURVEY_ANSWERS, type SurveyAnswer } from '@carfax/shared';
import { useEffect, useState } from 'react';
import { useSession } from '@/auth/session';
import { track } from '@/lib/analytics';
import { fill, type ReportPageTexts } from './texts';

type Survey = Schema<'SurveyDto'>;

/**
 * The pilot's one question (product doc's demand test; web/09): "Would you have paid Rs X?" after a
 * free report. Answered once; paid and dealer-credit reports aren't asked.
 */
export function SurveyBox({ orderId, texts }: { orderId: string; texts: ReportPageTexts }) {
  const { api } = useSession();
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    unwrap(api.GET('/v1/reports/{orderId}/survey', { params: { path: { orderId } } }))
      .then((s) => current && setSurvey(s))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [api, orderId]);

  if (!survey?.ask) return null;
  if (survey.answer)
    return (
      <p role="status" className="rounded-lg bg-brand-50 p-4 text-brand-700">
        {texts.surveyThanks}
      </p>
    );

  async function answer(value: SurveyAnswer) {
    setBusy(true);
    try {
      const saved = await unwrap(
        api.POST('/v1/reports/{orderId}/survey', {
          params: { path: { orderId } },
          body: { answer: value },
        }),
      );
      track('survey_answer', { answer: value, pricePkr: saved.pricePkr });
      setSurvey(saved);
    } catch {
      // Already answered elsewhere, or offline: show the thanks anyway, the question is optional.
      setSurvey((s) => (s ? { ...s, answer: value } : s));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="space-y-3 rounded-lg border border-brand-200 bg-brand-50 p-4">
      <legend className="sr-only">{fill(texts.surveyQuestion, { price: survey.pricePkr })}</legend>
      <p aria-hidden className="font-semibold">
        {fill(texts.surveyQuestion, { price: survey.pricePkr.toLocaleString('en-PK') })}
      </p>
      <div className="flex gap-3">
        {SURVEY_ANSWERS.map((a) => (
          <button
            key={a}
            type="button"
            disabled={busy}
            onClick={() => void answer(a)}
            className="flex-1 rounded-lg border border-brand-600 bg-white px-4 py-2 font-semibold text-brand-700 disabled:opacity-60"
          >
            {texts[a]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
