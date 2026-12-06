import { type Locale, type Messages, messages } from '@carfax/i18n';

/** The report page's strings (web/09), placeholders left for the browser to fill. */
export type ReportPageTexts = Messages['web']['reportPage'];
export type BillPageTexts = Messages['web']['billPage'];

export const reportPageTexts = (locale: Locale): ReportPageTexts => messages[locale].web.reportPage;
export const billPageTexts = (locale: Locale): BillPageTexts => messages[locale].web.billPage;

/** Fills {placeholders}. */
export const fill = (text: string, params: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
