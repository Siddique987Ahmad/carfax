import { smsCost } from './costs';
import {
  type ChannelProvider,
  MessagingError,
  type OutgoingMessage,
  type SentMessage,
} from './types';

export interface HttpSmsOptions {
  /**
   * The gateway's send URL, with placeholders: {to} (923001234567), {to_local} (03001234567),
   * {to_e164} (+923001234567), {text}, {apiKey}, {sender}. Each value is URL-encoded.
   * e.g. https://gateway.example.pk/api/send?key={apiKey}&mask={sender}&to={to}&msg={text}
   */
  url: string;
  /** If set, the request is a form POST with this body (same placeholders); else a GET. */
  body?: string;
  apiKey?: string;
  /** The registered sender name ("mask") or number. */
  sender?: string;
  /** Many gateways answer 200 even on failure: when set, the response body must match. */
  successPattern?: RegExp;
  /** Captures the gateway's message id from the response body (first group). */
  idPattern?: RegExp;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * A generic HTTP SMS gateway (workers/04). No gateway is chosen yet (setup/02), and most Pakistani
 * gateways take one GET or form POST with the key, sender mask, number and text, so this covers
 * them through configuration. Give it a dedicated adapter if the chosen one needs more.
 */
export class HttpSmsProvider implements ChannelProvider {
  readonly channel = 'sms' as const;
  readonly name = 'sms_http';

  constructor(private readonly options: HttpSmsOptions) {}

  private fill(template: string, message: OutgoingMessage, text: string) {
    const digits = message.to.replace(/^\+/, '');
    const values: Record<string, string> = {
      to: digits,
      to_local: digits.replace(/^92/, '0'),
      to_e164: message.to,
      text,
      apiKey: this.options.apiKey ?? '',
      sender: this.options.sender ?? '',
    };
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in values ? encodeURIComponent(values[name]!) : match,
    );
  }

  async send(message: OutgoingMessage): Promise<SentMessage> {
    const text = message.sms;
    if (!text)
      throw new MessagingError('No SMS text for this message', 'sms', 'sms_no_text', false);
    let res: Response;
    let body: string;
    try {
      res = await (this.options.fetch ?? fetch)(
        this.fill(this.options.url, message, text),
        this.options.body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: this.fill(this.options.body, message, text),
              signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
            }
          : { signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000) },
      );
      body = await res.text();
    } catch (error) {
      // Never the URL: it holds the API key and the phone number.
      throw new MessagingError(
        `SMS request failed: ${(error as Error).name}`,
        'sms',
        'sms_network',
        true,
      );
    }
    if (!res.ok) {
      throw new MessagingError(
        `SMS gateway refused the message (HTTP ${res.status})`,
        'sms',
        `sms_http_${res.status}`,
        res.status >= 500 || res.status === 429,
      );
    }
    if (this.options.successPattern && !this.options.successPattern.test(body)) {
      throw new MessagingError(
        'SMS gateway did not confirm the message',
        'sms',
        'sms_rejected',
        false,
      );
    }
    return {
      channel: 'sms',
      provider: this.name,
      providerMessageId: this.options.idPattern?.exec(body)?.[1] ?? null,
      costEstimatePkr: smsCost(text),
    };
  }
}
