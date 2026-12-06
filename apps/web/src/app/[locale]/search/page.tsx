import { detectVehicleNumberKind, type VehicleNumberKind } from '@carfax/shared';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { SearchBox } from '@/components/SearchBox';
import { checkPath } from '@/lib/check-path';
import { isLocale, localePath, translator } from '@/i18n/locales';
import { searchBoxProps } from '@/lib/search';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; type?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  // Search pages are never indexed.
  return { title: translator(locale)('web.meta.searchTitle'), robots: { index: false } };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const asKind = (v: string): VehicleNumberKind | undefined =>
  v === 'plate' || v === 'chassis' ? v : undefined;

/**
 * The search box without JavaScript (web/06): `?q=` is normalised and redirected to
 * `/check/<number>`; a number that can't be a plate or chassis comes back here with the reason.
 */
export default async function SearchPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const q = one(query.q).trim();
  const kind = asKind(one(query.type));
  const path = q ? checkPath(q, kind) : null;
  if (path) redirect(localePath(locale, path));
  const t = translator(locale);
  const box = searchBoxProps(locale);
  const error = !q
    ? undefined
    : (kind ?? detectVehicleNumberKind(q)) === 'chassis'
      ? box.texts.invalidChassis
      : box.texts.invalidPlate;
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">{t('web.search.title')}</h1>
      <p className="text-slate-700">{t('web.search.text')}</p>
      <SearchBox {...box} defaultValue={q} defaultKind={kind} initialError={error} />
    </section>
  );
}
