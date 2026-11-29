import { whatsappCost } from './costs';
import {
  type ChannelProvider,
  MessagingError,
  type OutgoingMessage,
  type SentMessage,
} from './types';

export interface WhatsAppCloudOptions {
  phoneNumberId: string;
  accessToken: string;
  /** Graph API version; check https://developers.facebook.com/docs/graph-api/changelog/versions. */
  apiVersion?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Cloud API errors worth retrying: throughput and pair rate limits, and temporary errors. Others
 * (e.g. 131026 "unable to deliver": not on WhatsApp; 132001 template not approved) are final, so
 * the caller falls back to SMS.
 */
const RETRYABLE_CODES = new Set([130429, 131056, 131000, 133004]);

/** WhatsApp Business Cloud API (Meta): sends approved templates (workers/04). */
export class WhatsAppCloudProvider implements ChannelProvider {
  readonly channel = 'whatsapp' as const;
  readonly name = 'whatsapp_cloud';
  private readonly url: string;

  constructor(private readonly options: WhatsAppCloudOptions) {
    const base = options.baseUrl ?? 'https://graph.facebook.com';
    this.url = `${base}/${options.apiVersion ?? 'v26.0'}/${options.phoneNumberId}/messages`;
  }

  async send(message: OutgoingMessage): Promise<SentMessage> {
    const template = message.whatsapp;
    if (!template)
      throw new MessagingError(
        'No WhatsApp template for this message',
        'whatsapp',
        'whatsapp_no_template',
        false,
      );
    let res: Response;
    try {
      res = await (this.options.fetch ?? fetch)(this.url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.options.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: message.to.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: template.name,
            language: { code: template.language },
            components: template.components,
          },
        }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new MessagingError(
        `WhatsApp request failed: ${(error as Error).name}`,
        'whatsapp',
        'whatsapp_network',
        true,
      );
    }
    const body = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { code?: number };
    };
    if (!res.ok || !body.messages?.[0]?.id) {
      const code = body.error?.code;
      // Only the code goes into the error: Meta's details can contain the phone number.
      throw new MessagingError(
        `WhatsApp refused the message (HTTP ${res.status}${code ? `, code ${code}` : ''})`,
        'whatsapp',
        code ? `whatsapp_${code}` : `whatsapp_http_${res.status}`,
        res.status >= 500 || (code !== undefined && RETRYABLE_CODES.has(code)),
      );
    }
    return {
      channel: 'whatsapp',
      provider: this.name,
      providerMessageId: body.messages[0].id,
      costEstimatePkr: whatsappCost(template),
    };
  }
}
