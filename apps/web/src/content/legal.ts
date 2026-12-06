import { RETENTION_DAYS } from '@carfax/shared';

/**
 * The legal pages (web/04), in English until a Pakistani lawyer has reviewed them; the Urdu
 * translation follows that review. The data notice repeats the product doc's privacy rules
 * word for word where it can. `[COMPANY]` and `[LAW]` wait for the company registration
 * (open question in the plan).
 *
 * `reviewedOn`: the lawyer's review date ('YYYY-MM-DD'). While null, the page says it's a draft
 * and isn't indexed or listed in the sitemap.
 */
export interface LegalSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface LegalDocument {
  slug: '/terms' | '/privacy' | '/how-our-data-works';
  title: string;
  summary: string;
  reviewedOn: string | null;
  sections: LegalSection[];
}

const COMPANY = '[COMPANY]';

export const DATA_NOTICE: LegalDocument = {
  slug: '/how-our-data-works',
  title: 'How our data works',
  summary: 'Where car histories come from, what a report shows, and what it never shows.',
  reviewedOn: null,
  sections: [
    {
      heading: 'Where the records come from',
      paragraphs: [
        'Partner workshops use our free app to record each job when they service a car: the date, the odometer reading (with a photo of the odometer), the work done and the city. A car history report is made from these records.',
        "We only have records from partner workshops. Work done at other workshops doesn't appear.",
      ],
    },
    {
      heading: 'Our rules',
      bullets: [
        'Reports describe the car, never the person.',
        'No owner names, phone numbers or workshop customer details appear in any report.',
        'A report shows only what partner workshops recorded. No record is not proof of no accident.',
        "A car owner can request a copy of their car's record and report a wrong entry.",
      ],
    },
    {
      heading: 'What a report shows',
      bullets: [
        'The car: make, model, year, current registration and the last 4 characters of the chassis number.',
        'Every odometer reading, in date order, with a warning when a reading is lower than an earlier one.',
        'Each service or repair: date, type of work and the city of the workshop. The workshop name only if it chose to show it.',
        'Denting and painting work, marked as possible accident repair.',
        'Records a car owner has disputed, marked "under review" until our team decides.',
      ],
    },
    {
      heading: 'What a report never shows',
      bullets: [
        "The names or phone numbers of the car's owners or the workshop's customers.",
        'Odometer photos, bills, prices or notes the workshop wrote.',
      ],
    },
    {
      heading: 'At the workshop',
      paragraphs: [
        'The workshop\'s job card tells the customer: "This car\'s service record (not your name or phone number) may appear in car history reports."',
        "Workshops keep their customers' names and phone numbers to send bills and service reminders. Customers can stop reminders at any time by replying STOP.",
      ],
    },
    {
      heading: 'If a record is wrong',
      paragraphs: [
        'The owner of a car can claim it on this site, with the phone number the workshop has for them or the full chassis number from the registration book. They can then see its record for free and report a wrong entry. The entry is marked "under review" until our team checks it with the workshop and corrects or keeps it.',
      ],
    },
  ],
};

export const PRIVACY: LegalDocument = {
  slug: '/privacy',
  title: 'Privacy policy',
  summary: 'What personal data we collect, why, and how long we keep it.',
  reviewedOn: null,
  sections: [
    {
      heading: 'Who we are',
      paragraphs: [`This site and the workshop app are run by ${COMPANY}.`],
    },
    {
      heading: 'What we collect from you',
      bullets: [
        'Your phone number, when you sign in with a code sent to it. We send your report link to it.',
        'The plates and chassis numbers you search, to show results and measure how often we have a history. Your IP address is kept only as a one-way code, for 30 days, to stop abuse.',
        "Your report orders and payments. Payments are made on JazzCash, Easypaisa or the card provider's own page: we never see your card number or wallet PIN.",
        'If you claim a car or report a wrong record: the claim, your message and our decision.',
        'A sign-in cookie, so you stay signed in. No advertising or analytics cookies.',
        'Which steps of the site are used (a search found a history, a report was opened, a survey answer), without your number, the plate or the report, and without cookies. Error reports when the site breaks, with plates, links and phone numbers removed.',
      ],
    },
    {
      heading: 'What workshops record about their customers',
      paragraphs: [
        "Partner workshops record their customers' names and phone numbers in their own customer list, to send bills and service reminders. Only that workshop sees them. They never appear in a report or on this site.",
      ],
    },
    {
      heading: 'How long we keep it',
      bullets: [
        `IP codes on searches: ${RETENTION_DAYS.searchIpHash} days.`,
        `Unpaid report orders: ${RETENTION_DAYS.unpaidOrder} days.`,
        'Service records, built reports and paid orders are kept, because they are the history that reports are made from.',
      ],
    },
    {
      heading: 'Who we share it with',
      bullets: [
        'WhatsApp (Meta) and our SMS provider, to deliver codes, bills, reminders and report links.',
        'Payment providers, for payments you make.',
        'Our hosting and storage providers, who keep the data for us.',
        'PostHog (usage counts) and Sentry (error reports), which receive the counts and error reports described above.',
        'Nobody else, unless the law requires it.',
      ],
    },
    {
      heading: 'Your choices',
      paragraphs: [
        `To see, correct or delete your personal data, contact ${COMPANY}. Reply STOP to any reminder to stop reminders.`,
      ],
    },
  ],
};

export const TERMS: LegalDocument = {
  slug: '/terms',
  title: 'Terms of use',
  summary: 'The rules for using this site and its reports.',
  reviewedOn: null,
  sections: [
    {
      heading: 'What a report is',
      paragraphs: [
        "A report is a copy of what partner workshops recorded about a car, on the day it was made. It isn't an inspection, a valuation or a guarantee. Work done elsewhere doesn't appear, so a short history isn't proof that nothing else happened. Always have a car inspected before you buy it.",
      ],
    },
    {
      heading: 'Using reports',
      bullets: [
        'You may share a report with a buyer or seller of the car, including with a share link.',
        "You may not copy reports in bulk, resell them, or use the site to collect data about cars or people. Automated searching isn't allowed.",
      ],
    },
    {
      heading: 'Prices and refunds',
      paragraphs: [
        "Prices are shown before you pay. If we can't deliver a report you paid for, we refund you. Dealer plan credits that aren't used expire at the end of the month.",
      ],
    },
    {
      heading: 'Mistakes in records',
      paragraphs: [
        "Records are entered by workshops. We check them for signs of mistakes, but we can't promise every record is right. If you own the car and a record is wrong, report it and we'll check it.",
      ],
    },
    {
      heading: 'Who runs this site',
      paragraphs: [`This site is run by ${COMPANY}. These terms are governed by [LAW].`],
    },
  ],
};

export const LEGAL_DOCUMENTS = [TERMS, PRIVACY, DATA_NOTICE] as const;
