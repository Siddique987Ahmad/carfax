/**
 * The pilot's demand test (product doc; web/09): after a free report, "Would you have paid Rs X for
 * this?". Each order gets one of these prices, picked from its id, so the answers show how demand
 * changes with the price before any city turns paid.
 */
export const SURVEY_PRICES_PKR = [500, 1000, 1500] as const;
export const SURVEY_ANSWERS = ['yes', 'maybe', 'no'] as const;
export type SurveyAnswer = (typeof SURVEY_ANSWERS)[number];

/** The price asked for this order: the same every time, spread evenly over orders. */
export function surveyPriceFor(orderId: string): number {
  const hex = orderId.replace(/[^0-9a-f]/gi, '').slice(-8) || '0';
  return SURVEY_PRICES_PKR[Number.parseInt(hex, 16) % SURVEY_PRICES_PKR.length]!;
}
