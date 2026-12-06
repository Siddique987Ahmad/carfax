/** What a platform message is for (workers/04): stored in `messages.kind`. */
export const MESSAGE_KINDS = [
  'login_code',
  'bill',
  'reminder',
  'report',
  'dispute_result',
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** How a message goes out: WhatsApp first, SMS as the fallback. */
export const MESSAGE_CHANNELS = ['whatsapp', 'sms'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** How a garage's bills are sent (api/12): one tap from its own WhatsApp, or the Cloud API. */
export const BILL_SEND_METHODS = ['wa_me', 'cloud_api'] as const;
export type BillSendMethod = (typeof BILL_SEND_METHODS)[number];
