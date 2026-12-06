import { type Locale, t } from '@carfax/i18n';
import type { OutgoingMessage, WhatsAppTemplate } from './types';

/**
 * The WhatsApp templates to submit to Meta (workers/04), in English and Urdu ('en', 'ur'). The
 * bodies are in @carfax/i18n (`messages.*Template`); authentication templates use Meta's own text.
 */
export const WHATSAPP_TEMPLATES = {
  /** AUTHENTICATION, with a copy-code button: "<code> is your verification code." */
  loginCode: 'carfax_login_code',
  /** UTILITY: messages.billTemplate */
  bill: 'carfax_bill_ready',
  /** UTILITY: messages.reminderTemplate (Meta may classify it as MARKETING, which costs more). */
  reminder: 'carfax_service_reminder',
  /** UTILITY: messages.reportTemplate. */
  report: 'carfax_report_ready',
  /** UTILITY: messages.disputeTemplate (admin/19). */
  disputeResult: 'carfax_dispute_result',
} as const;

/** Template parameters can't hold newlines or tabs, or runs of spaces; keep them short. */
export function templateParam(value: string, max = 120): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat || '—';
}
const text = (value: string) => ({ type: 'text', text: templateParam(value) });

/** A login code: WhatsApp authentication template, SMS text as the fallback. */
export function loginCodeMessage(to: string, code: string, locale: Locale = 'en'): OutgoingMessage {
  const whatsapp: WhatsAppTemplate = {
    name: WHATSAPP_TEMPLATES.loginCode,
    language: locale,
    category: 'authentication',
    components: [
      { type: 'body', parameters: [text(code)] },
      // The copy-code button: Meta wants the code a second time, as the button's URL parameter.
      { type: 'button', sub_type: 'url', index: '0', parameters: [text(code)] },
    ],
  };
  return { to, kind: 'login_code', whatsapp, sms: t(locale, 'messages.loginCodeSms', { code }) };
}

export interface BillSummary {
  garage: string;
  car: string;
  plate: string;
  /** YYYY-MM-DD */
  date: string;
  totalPkr: number;
  link: string;
}

/**
 * A bill through the Cloud API (workers/04). A template can't carry the item list (one line per
 * parameter, no newlines), so it gives the total and the link to the full bill page (api/12).
 */
export function billMessage(to: string, bill: BillSummary, locale: Locale = 'en'): OutgoingMessage {
  const amount = bill.totalPkr.toLocaleString('en-PK');
  const whatsapp: WhatsAppTemplate = {
    name: WHATSAPP_TEMPLATES.bill,
    language: locale,
    category: 'utility',
    components: [
      {
        type: 'body',
        parameters: [bill.garage, bill.car, bill.plate, bill.date, amount, bill.link].map(text),
      },
    ],
  };
  const sms = t(locale, 'messages.billSms', {
    garage: bill.garage,
    car: bill.car,
    plate: bill.plate,
    amount,
    link: bill.link,
  });
  return { to, kind: 'bill', whatsapp, sms };
}

export interface ReminderSummary {
  garage: string;
  car: string;
  plate: string;
  /** The work that's due, already in the message's language, e.g. "oil change". */
  work: string;
  /** YYYY-MM-DD */
  date: string;
}

/** An automatic service reminder (workers/05). Both versions tell the customer how to opt out. */
export function reminderMessage(
  to: string,
  reminder: ReminderSummary,
  locale: Locale = 'en',
): OutgoingMessage {
  const whatsapp: WhatsAppTemplate = {
    name: WHATSAPP_TEMPLATES.reminder,
    language: locale,
    category: 'utility',
    components: [
      {
        type: 'body',
        parameters: [
          reminder.car,
          reminder.plate,
          reminder.work,
          reminder.date,
          reminder.garage,
        ].map(text),
      },
    ],
  };
  return {
    to,
    kind: 'reminder',
    whatsapp,
    sms: t(locale, 'messages.reminderSms', { ...reminder }),
  };
}

/** "Your report is ready", with the link to the report page (workers/07). */
export function reportReadyMessage(
  to: string,
  report: { car: string; plate: string; link: string },
  locale: Locale = 'en',
): OutgoingMessage {
  const whatsapp: WhatsAppTemplate = {
    name: WHATSAPP_TEMPLATES.report,
    language: locale,
    category: 'utility',
    components: [{ type: 'body', parameters: [report.car, report.plate, report.link].map(text) }],
  };
  return { to, kind: 'report', whatsapp, sms: t(locale, 'messages.reportSms', { ...report }) };
}

/** The outcome of a car owner's dispute (admin/19): fixed or not, with the team's note. */
export function disputeResultMessage(
  to: string,
  dispute: { car: string; plate: string; fixed: boolean; note: string },
  locale: Locale = 'en',
): OutgoingMessage {
  const outcome = t(locale, dispute.fixed ? 'messages.disputeFixed' : 'messages.disputeRejected');
  const whatsapp: WhatsAppTemplate = {
    name: WHATSAPP_TEMPLATES.disputeResult,
    language: locale,
    category: 'utility',
    components: [
      {
        type: 'body',
        parameters: [dispute.car, dispute.plate, outcome, dispute.note].map(text),
      },
    ],
  };
  return {
    to,
    kind: 'dispute_result',
    whatsapp,
    sms: t(locale, 'messages.disputeSms', {
      car: dispute.car,
      plate: dispute.plate,
      outcome,
      note: templateParam(dispute.note, 300),
    }),
  };
}
