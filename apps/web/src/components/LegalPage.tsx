import type { Metadata } from 'next';
import type { LegalDocument } from '@/content/legal';
import { alternates, type Locale, translator } from '@/i18n/locales';

/** Page metadata for a legal page: not indexed until the lawyer's review is recorded. */
export function legalMetadata(doc: LegalDocument, locale: Locale): Metadata {
  return {
    title: doc.title,
    description: doc.summary,
    alternates: alternates(doc.slug, locale),
    robots: doc.reviewedOn ? undefined : { index: false, follow: true },
  };
}

/**
 * One legal page (web/04). The text is English in both languages until it's been reviewed (the
 * Urdu comes after), so the article is marked `lang="en" dir="ltr"` on /ur too.
 */
export function LegalPage({ doc, locale }: { doc: LegalDocument; locale: Locale }) {
  const t = translator(locale);
  return (
    <div className="space-y-4">
      {!doc.reviewedOn && (
        <p className="rounded-lg bg-warning-100 px-4 py-3 font-medium text-warning-700">
          {t('web.legal.draft')}
        </p>
      )}
      {locale !== 'en' && <p className="text-sm text-slate-500">{t('web.legal.englishOnly')}</p>}
      <article lang="en" dir="ltr" className="max-w-3xl space-y-6 font-sans leading-relaxed">
        <header>
          <h1 className="text-3xl font-bold">{doc.title}</h1>
          <p className="mt-2 text-slate-600">{doc.summary}</p>
        </header>
        {doc.sections.map((s) => (
          <section key={s.heading} className="space-y-2">
            <h2 className="text-xl font-semibold">{s.heading}</h2>
            {s.paragraphs?.map((p) => (
              <p key={p} className="text-slate-700">
                {p}
              </p>
            ))}
            {s.bullets && (
              <ul className="list-disc space-y-1 ps-5 text-slate-700">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </article>
      <p className="text-sm text-slate-500">
        {doc.reviewedOn
          ? t('web.legal.reviewedOn', { date: doc.reviewedOn })
          : t('web.legal.notReviewed')}
      </p>
    </div>
  );
}
