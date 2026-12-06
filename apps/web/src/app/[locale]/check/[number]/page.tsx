import { normaliseVehicleNumber, type VehicleNumberKind } from '@carfax/shared';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { CoverageDisclaimer } from '@/components/CoverageDisclaimer';
import { PreviewCard } from '@/components/PreviewCard';
import { SearchBox } from '@/components/SearchBox';
import { checkPath } from '@/lib/check-path';
import { isLocale, localePath, translator } from '@/i18n/locales';
import { previewTexts } from '@/lib/preview';
import { searchBoxProps } from '@/lib/search';
import { COVERED_CITIES } from '@/lib/site';

type Props = {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<{ type?: string | string[] }>;
};

const asKind = (v: string | string[] | undefined): VehicleNumberKind | undefined =>
  v === 'plate' || v === 'chassis' ? v : undefined;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, number } = await params;
  if (!isLocale(locale)) return {};
  const t = translator(locale);
  // Result pages can be shared, but search engines must not list every plate.
  return {
    title: t('web.check.title', { number: decodeURIComponent(number).toUpperCase() }),
    robots: { index: false, follow: false },
  };
}

/**
 * A search result (web/06): `/check/LEA1234`. Any spelling of the number redirects to the
 * normalised one, so `LEA-1234`, `lea 1234` and `LEA1234` share one URL. The free preview (web/07)
 * is loaded by the buyer's browser; the page itself has no car data, so it can be cached.
 */
export default async function CheckPage({ params, searchParams }: Props) {
  const { locale, number } = await params;
  if (!isLocale(locale)) notFound();
  const raw = decodeURIComponent(number);
  const kind = asKind((await searchParams).type);
  const found = normaliseVehicleNumber(raw, kind);
  if (!found) notFound();
  const canonical = checkPath(found.key, found.kind)!;
  const current = `/check/${raw}${kind ? `?type=${kind}` : ''}`;
  if (canonical !== current) permanentRedirect(localePath(locale, canonical));
  const t = translator(locale);
  return (
    <section className="max-w-xl space-y-4">
      <p className="text-sm font-medium text-slate-500">{t(`web.check.${found.kind}`)}</p>
      <h1 className="text-2xl font-semibold">{t('web.check.title', { number: found.key })}</h1>
      <PreviewCard
        query={found.key}
        kind={found.kind}
        texts={previewTexts(locale)}
        coveredCities={COVERED_CITIES.map((c) => t(`web.cities.${c}`)).join(
          locale === 'ur' ? '، ' : ', ',
        )}
        reportHref={localePath(locale, `${canonical.split('?')[0]}/report`)}
        garagesHref={localePath(locale, '/garages')}
      />
      <CoverageDisclaimer locale={locale} />
      <h2 className="pt-4 font-semibold">{t('web.check.another')}</h2>
      <SearchBox {...searchBoxProps(locale)} />
    </section>
  );
}
