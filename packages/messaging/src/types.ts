import type { MessageChannel, MessageKind } from '@carfax/shared';

export type Channel = MessageChannel;
export type { MessageKind };

/** An approved WhatsApp template (Meta must approve each name, category and language). */
export interface WhatsAppTemplate {
  name: string;
  /** Template language code as approved by Meta, e.g. 'en' or 'ur'. */
  language: string;
  category: 'authentication' | 'utility';
  /** The `template.components` of the Cloud API request. */
  components: unknown[];
}

/**
 * One message to one phone. Business-started WhatsApp messages must be approved templates, so a
 * message carries its WhatsApp template and the plain text used by SMS (and printed locally).
 */
export interface OutgoingMessage {
  /** +923001234567 */
  to: string;
  kind: MessageKind;
  whatsapp?: WhatsAppTemplate;
  sms?: string;
}

export interface SentMessage {
  channel: Channel;
  /** e.g. 'whatsapp_cloud', 'sms_http', 'console', 'memory' */
  provider: string;
  /** The provider's id, used to match delivery webhooks (WhatsApp's wamid). */
  providerMessageId: string | null;
  /** Rough cost in rupees (setup/11), from COST_ESTIMATES_PKR. */
  costEstimatePkr: number;
}

/**
 * A send that failed. `code` is safe to log and store (e.g. 'whatsapp_131026'); the message never
 * contains the phone number, the text or provider credentials.
 */
export class MessagingError extends Error {
  constructor(
    message: string,
    readonly channel: Channel,
    readonly code: string,
    /** Worth trying again later (rate limits, outages); false for e.g. "not on WhatsApp". */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'MessagingError';
  }
}

export interface ChannelProvider {
  readonly channel: Channel;
  readonly name: string;
  send(message: OutgoingMessage): Promise<SentMessage>;
}
