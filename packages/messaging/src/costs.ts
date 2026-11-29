import type { WhatsAppTemplate } from './types';

/**
 * Cost estimates per message in rupees, for the message log and the cost tracking in setup/11.
 * PLACEHOLDERS until the accounts exist (setup/02): replace with Meta's current rate card for
 * Pakistan (per template category) and the chosen SMS gateway's price per SMS segment.
 */
export const COST_ESTIMATES_PKR = {
  whatsapp: { authentication: 2, utility: 2 },
  smsPerSegment: 0.6,
} as const;

// GSM 03.38 basic characters (plus the extension table, which counts double).
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';

/** How many SMS parts a text needs: 160/153 characters in GSM-7, 70/67 in UCS-2 (e.g. Urdu). */
export function smsSegments(text: string): number {
  let gsmLength = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) gsmLength += 1;
    else if (GSM_EXTENDED.includes(ch)) gsmLength += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) return gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153);
  const units = text.length; // UTF-16 code units, as UCS-2 counts them
  return units <= 70 ? 1 : Math.ceil(units / 67);
}

export const whatsappCost = (template: WhatsAppTemplate) =>
  COST_ESTIMATES_PKR.whatsapp[template.category];
export const smsCost = (text: string) =>
  Math.round(smsSegments(text) * COST_ESTIMATES_PKR.smsPerSegment * 100) / 100;
