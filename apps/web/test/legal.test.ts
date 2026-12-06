import { t } from '@carfax/i18n';
import { describe, expect, it } from 'vitest';
import { DATA_NOTICE, LEGAL_DOCUMENTS } from '../src/content/legal';
import { PUBLIC_PAGES } from '../src/lib/site';

const text = (doc: (typeof LEGAL_DOCUMENTS)[number]) =>
  doc.sections
    .flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.bullets ?? [])])
    .join('\n');

describe('legal pages (web/04)', () => {
  it("the data notice repeats the product doc's privacy rules word for word", () => {
    const notice = text(DATA_NOTICE);
    for (const rule of [
      'Reports describe the car, never the person.',
      'No owner names, phone numbers or workshop customer details appear in any report.',
      'No record is not proof of no accident.',
      "A car owner can request a copy of their car's record and report a wrong entry.",
    ])
      expect(notice).toContain(rule);
  });

  it("quotes the garage app's job card notice exactly", () => {
    expect(text(DATA_NOTICE)).toContain(`"${t('en', 'notice.jobCard')}"`);
  });

  it('unreviewed pages are drafts and stay out of the sitemap', () => {
    for (const doc of LEGAL_DOCUMENTS) {
      expect(doc.reviewedOn).toBeNull();
      expect(PUBLIC_PAGES).not.toContain(doc.slug);
    }
  });
});
