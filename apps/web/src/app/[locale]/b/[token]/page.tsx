import { createApiClient } from '@carfax/api-client';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { billPageTexts, fill } from '@/components/report/texts';
import { isLocale, translator } from '@/i18n/locales';
import { loadServerConfig } from '@/lib/config';

type Props = { params: Promise<{ locale: string; token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: billPageTexts(locale).metaTitle,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

const rupees = (n: number) => `Rs ${n.toLocaleString('en-PK')}`;

/** The bill a garage sent on WhatsApp, by its link's token (api/12). Null when the link is wrong. */
async function loadBill(token: string) {
  const api = createApiClient({ baseUrl: loadServerConfig().NEXT_PUBLIC_API_URL });
  const { data } = await api.GET('/v1/bills/{token}', {
    params: { path: { token } },
    cache: 'no-store',
  });
  return data ?? null;
}

/**
 * A garage's bill (api/12, web/09): `/b/<token>` from the WhatsApp message. No sign-in and no phone
 * numbers; rendered on the server (the bill endpoint has no per-IP limit), so it opens fast on any
 * phone. Ends with the `bill.notice` text: the car's record may appear in history reports.
 */
export default async function BillPage({ params }: Props) {
  const { locale, token } = await params;
  if (!isLocale(locale) || !/^[\w-]{16,64}$/.test(token)) notFound();
  const b = billPageTexts(locale);
  const t = translator(locale);
  const bill = await loadBill(token);
  if (!bill)
    return (
      <p role="alert" className="max-w-xl rounded-lg border border-slate-200 p-5">
        {b.missing}
      </p>
    );
  const car = [bill.car.make, bill.car.model, bill.car.year].filter(Boolean).join(' ');
  return (
    <article className="mx-auto max-w-xl space-y-5">
      <header className="space-y-1 border-b-2 border-brand-600 pb-3">
        <h1 className="text-2xl font-semibold">{b.title}</h1>
        <p className="font-medium">{fill(b.from, { garage: bill.garage.name })}</p>
        <p className="text-sm text-slate-600">
          {[bill.garage.address, t(`web.cities.${bill.garage.city as 'Lahore'}`)]
            .filter(Boolean)
            .join(', ')}
        </p>
      </header>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-slate-600">{t('report.car')}</dt>
        <dd>{car || '—'}</dd>
        <dt className="text-slate-600">{t('report.plate')}</dt>
        <dd>
          <bdi>{bill.car.regNo ?? '—'}</bdi>
        </dd>
        <dt className="text-slate-600">{t('report.date')}</dt>
        <dd>
          <bdi>{bill.serviceDate}</bdi>
        </dd>
        <dt className="text-slate-600">{b.odometer}</dt>
        <dd>
          {bill.odometerKm === null
            ? t('report.notWorking')
            : t('report.km', { km: bill.odometerKm.toLocaleString('en-PK') })}
        </dd>
      </dl>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-300 text-slate-600">
            <th className="py-2 text-start font-medium">{b.item}</th>
            <th className="py-2 text-end font-medium">{b.price}</th>
          </tr>
        </thead>
        <tbody>
          {bill.items.map((item, i) => (
            <tr key={i} className="border-b border-slate-200 align-top">
              <td className="py-2">
                <p>{t(`workTypes.${item.workType as 'oil_change'}`)}</p>
                {item.description && <p className="text-slate-600">{item.description}</p>}
                {item.partName && (
                  <p className="text-slate-600">
                    {b.part}: {item.partName}
                  </p>
                )}
              </td>
              <td className="py-2 text-end whitespace-nowrap">
                {item.partPricePkr !== null && (
                  <p>
                    {b.part} <bdi>{rupees(item.partPricePkr)}</bdi>
                  </p>
                )}
                {item.labourPricePkr !== null && (
                  <p>
                    {b.labour} <bdi>{rupees(item.labourPricePkr)}</bdi>
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-2">{b.total}</td>
            <td className="py-2 text-end">
              <bdi>{rupees(bill.totalPkr)}</bdi>
            </td>
          </tr>
        </tfoot>
      </table>
      {bill.nextServiceDueDate && (
        <p className="rounded-lg bg-brand-50 p-3 font-medium text-brand-700">
          {fill(b.nextService, { date: bill.nextServiceDueDate })}
        </p>
      )}
      <p className="text-sm text-slate-600">{t('bill.notice')}</p>
    </article>
  );
}
