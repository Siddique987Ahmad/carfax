import { dir, type Locale, type MessageKey, t } from '@carfax/i18n';
import type { ReportService, ReportSnapshot, WorkType } from '@carfax/shared';
import { MileageChart } from './MileageChart';

export interface ReportVerification {
  /** Where the QR code points: the report's public verification page (web/10). */
  url: string;
  /** Short code printed under the QR, for typing in by hand. */
  code: string;
  /** The QR code as an SVG string (`qrSvg`). */
  qrSvg: string;
}

export interface ReportDocumentProps {
  snapshot: ReportSnapshot;
  locale: Locale;
  /**
   * The QR code and code for the PDF (workers/07). Optional on the website (web/09): the code exists
   * only once the PDF is made, and the page itself is the original.
   */
  verification?: ReportVerification;
}

const num = (n: number) => n.toLocaleString('en-PK');
/**
 * Keeps a left-to-right run (a date, a number) in one piece inside an Urdu sentence: without the
 * isolate marks, "2025-01-01" shows as "01-01-2025" in right-to-left text.
 */
const isolateIn = (locale: Locale) => (s: string) => (locale === 'ur' ? `\u2066${s}\u2069` : s);

/**
 * The car history report (workers/07), as one component for the PDF and the report page (web/09),
 * so they can't show different things. Everything comes from the snapshot (workers/06); texts from
 * @carfax/i18n `report.*`. Styled with Tailwind; the CSS is generated into `report-css.ts`
 * (`pnpm --filter @carfax/report-template generate`) so the PDF needs no build step.
 */
export function ReportDocument({ snapshot, locale, verification }: ReportDocumentProps) {
  const tr = (key: string, params?: Record<string, string | number>) =>
    t(locale, `report.${key}` as MessageKey, params);
  const isolate = isolateIn(locale);
  const km = (value: number) => tr('km', { km: isolate(num(value)) });
  const { car, summary } = snapshot;
  const carName = [car.make, car.model].filter(Boolean).join(' ') || '—';
  const works = (s: ReportService) =>
    s.workTypes
      .map((w) => t(locale, `workTypes.${w as WorkType}`))
      .join(locale === 'ur' ? '، ' : ', ') || '—';
  const bodyWork = snapshot.services.filter((s) => s.bodyWork);

  return (
    <article
      dir={dir(locale)}
      lang={locale}
      className={`mx-auto max-w-3xl bg-white p-8 text-sm text-gray-900 ${
        // Urdu line heights: see build-css.ts.
        locale === 'ur' ? 'font-urdu' : 'font-sans leading-relaxed'
      }`}
    >
      <header className="flex items-start justify-between gap-6 border-b-2 border-brand-600 pb-4">
        <div>
          <p className="text-xs font-semibold tracking-wide text-brand-600 uppercase">Carfax</p>
          <h1 className="mt-1 text-2xl font-bold">{tr('title')}</h1>
          <p className="mt-1 text-gray-600">
            {tr('builtOn', { date: isolate(snapshot.builtAt.slice(0, 10)) })}
          </p>
        </div>
        {verification && (
          <figure className="w-28 shrink-0 text-center" data-testid="verify-qr">
            <div
              className="h-28 w-28"
              // The QR is an SVG made by `qrcode`, from our own URL: not user input.
              dangerouslySetInnerHTML={{ __html: verification.qrSvg }}
            />
            <figcaption className="mt-1 font-mono text-xs" dir="ltr">
              {verification.code}
            </figcaption>
          </figure>
        )}
      </header>

      <section className="mt-6 grid grid-cols-2 gap-x-8 gap-y-2">
        <Field label={tr('car')} value={carName} />
        <Field label={tr('plate')} value={car.regNo ?? '—'} ltr />
        <Field label={tr('year')} value={car.year ? String(car.year) : '—'} ltr />
        <Field label={tr('chassis')} value={car.chassisLast4 ? `…${car.chassisLast4}` : '—'} ltr />
      </section>

      <section className="mt-6 rounded-lg bg-gray-50 p-4">
        <h2 className="text-base font-bold break-after-avoid">{tr('summary')}</h2>
        <dl className="mt-2 grid grid-cols-2 gap-x-8 gap-y-2">
          <Field label={tr('records')} value={num(summary.records)} ltr />
          <Field
            label={tr('lastReading')}
            value={summary.lastOdometerKm === null ? '—' : km(summary.lastOdometerKm)}
          />
          <Field label={tr('firstRecord')} value={summary.firstDate ?? '—'} ltr />
          <Field label={tr('lastRecord')} value={summary.lastDate ?? '—'} ltr />
          <Field
            label={tr('rollbacks')}
            value={summary.rollbacks ? num(summary.rollbacks) : tr('none')}
            tone={summary.rollbacks ? 'danger' : undefined}
          />
          <Field
            label={tr('bodyWork')}
            value={summary.bodyWork ? num(summary.bodyWork) : tr('none')}
            tone={summary.bodyWork ? 'warning' : undefined}
          />
        </dl>
      </section>

      {snapshot.rollbacks.length > 0 && (
        <section className="mt-6 rounded-lg border border-danger-600 bg-danger-50 p-4">
          <h2 className="text-base font-bold text-danger-700">{tr('rollbacksTitle')}</h2>
          <ul className="mt-2 list-disc space-y-1 ps-5">
            {snapshot.rollbacks.map((r) => (
              <li key={`${r.date}-${r.km}`}>
                {tr('rollbackLine', {
                  date: isolate(r.date),
                  km: isolate(num(r.km)),
                  previousKm: isolate(num(r.previousKm)),
                  previousDate: isolate(r.previousDate),
                })}
              </li>
            ))}
          </ul>
        </section>
      )}

      {bodyWork.length > 0 && (
        <section className="mt-6 rounded-lg border border-warning-600 bg-warning-50 p-4">
          <h2 className="text-base font-bold text-warning-700">{tr('bodyWorkTitle')}</h2>
          <p className="mt-1">{tr('bodyWorkNote')}</p>
          <ul className="mt-2 list-disc space-y-1 ps-5">
            {bodyWork.map((s) => (
              <li key={s.jobId}>
                <bdi>{s.date}</bdi> · {works(s)} · {s.city}
              </li>
            ))}
          </ul>
        </section>
      )}

      {snapshot.mileage.length > 1 && (
        <section className="mt-6 break-inside-avoid">
          <h2 className="text-base font-bold break-after-avoid">{tr('mileageTitle')}</h2>
          <MileageChart
            mileage={snapshot.mileage}
            rollbacks={snapshot.rollbacks}
            label={tr('mileageAlt', { count: snapshot.mileage.length })}
          />
        </section>
      )}

      <section className="mt-6">
        <h2 className="text-base font-bold break-after-avoid">{tr('servicesTitle')}</h2>
        {snapshot.services.length === 0 ? (
          <p className="mt-2 text-gray-600">{tr('noRecords')}</p>
        ) : (
          <table className="mt-2 w-full border-collapse">
            <thead>
              <tr className="border-b border-gray-300 text-start text-xs text-gray-600">
                <th className="py-2 pe-3 text-start font-semibold">{tr('date')}</th>
                <th className="py-2 pe-3 text-start font-semibold">{tr('reading')}</th>
                <th className="py-2 pe-3 text-start font-semibold">{tr('work')}</th>
                <th className="py-2 text-start font-semibold">{tr('where')}</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.services.map((s) => (
                <ServiceRow key={s.jobId} service={s} locale={locale} tr={tr} km={km} />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <footer className="mt-8 border-t border-gray-300 pt-4 text-xs text-gray-600">
        <p>{tr('disclaimer')}</p>
        {verification && (
          <p className="mt-2">
            {tr('verify', { url: isolate(verification.url) })} ·{' '}
            {tr('verifyCode', { code: isolate(verification.code) })}
          </p>
        )}
      </footer>
    </article>
  );
}

function Field(props: {
  label: string;
  value: string;
  ltr?: boolean;
  tone?: 'danger' | 'warning';
}) {
  const tone =
    props.tone === 'danger'
      ? 'text-danger-700 font-bold'
      : props.tone === 'warning'
        ? 'text-warning-700 font-bold'
        : 'font-semibold';
  return (
    <div>
      <dt className="text-xs text-gray-600">{props.label}</dt>
      {/* <bdi> keeps a plate or date in order, still aligned with the page's direction. */}
      <dd className={tone}>{props.ltr ? <bdi>{props.value}</bdi> : props.value}</dd>
    </div>
  );
}

function ServiceRow(props: {
  service: ReportService;
  locale: Locale;
  tr: (key: string, params?: Record<string, string | number>) => string;
  km: (value: number) => string;
}) {
  const { service: s, locale, tr, km } = props;
  return (
    <tr className="break-inside-avoid border-b border-gray-200 align-top">
      <td className="py-2 pe-3 whitespace-nowrap">
        <bdi>{s.date}</bdi>
      </td>
      <td className="py-2 pe-3 whitespace-nowrap">
        {s.odometerKm === null ? tr('notWorking') : km(s.odometerKm)}
      </td>
      <td className="py-2 pe-3">
        {s.workTypes
          .map((w) => t(locale, `workTypes.${w as WorkType}`))
          .join(locale === 'ur' ? '، ' : ', ') || '—'}
        {s.bodyWork && (
          <span className="ms-2 rounded bg-warning-100 px-1.5 py-0.5 text-xs font-semibold text-warning-700">
            {tr('bodyWorkBadge')}
          </span>
        )}
        {s.underReview && (
          <span className="ms-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs font-semibold text-gray-700">
            {tr('underReviewBadge')}
          </span>
        )}
      </td>
      <td className="py-2">
        {s.garage ?? tr('garageHidden')}, {s.city}
      </td>
    </tr>
  );
}
