import { smsCost, whatsappCost } from './costs';
import {
  type Channel,
  type ChannelProvider,
  MessagingError,
  type OutgoingMessage,
  type SentMessage,
} from './types';

let counter = 0;

/**
 * Local development (setup/03): prints the message to the terminal instead of sending it, straight
 * to stdout and never through the logger. Refused in production by the apps' config.
 */
export class ConsoleProvider implements ChannelProvider {
  readonly name = 'console';
  constructor(readonly channel: Channel = 'whatsapp') {}

  async send(message: OutgoingMessage): Promise<SentMessage> {
    const text = message.sms ?? JSON.stringify(message.whatsapp);
    process.stdout.write(`\n  [${this.channel} → ${message.to}] ${text}\n\n`);
    return {
      channel: this.channel,
      provider: this.name,
      providerMessageId: `console-${++counter}`,
      costEstimatePkr: 0,
    };
  }
}

/**
 * Tests: keeps every message sent, and can be told to fail for some numbers, e.g. "not on
 * WhatsApp", to test the SMS fallback.
 */
export class MemoryProvider implements ChannelProvider {
  readonly name = 'memory';
  /** Every message, with `seq`: the order across all memory providers. */
  readonly sent: (OutgoingMessage & { providerMessageId: string; seq: number })[] = [];
  /** Numbers this provider refuses, with the error code to use. */
  readonly failFor = new Map<string, { code: string; retryable: boolean }>();

  constructor(readonly channel: Channel) {}

  async send(message: OutgoingMessage): Promise<SentMessage> {
    const failure = this.failFor.get(message.to);
    if (failure)
      throw new MessagingError(
        'Refused (memory provider)',
        this.channel,
        failure.code,
        failure.retryable,
      );
    if (this.channel === 'whatsapp' && !message.whatsapp)
      throw new MessagingError(
        'No WhatsApp template for this message',
        'whatsapp',
        'whatsapp_no_template',
        false,
      );
    if (this.channel === 'sms' && !message.sms)
      throw new MessagingError('No SMS text for this message', 'sms', 'sms_no_text', false);
    const seq = ++counter;
    const providerMessageId = `memory-${this.channel}-${seq}`;
    this.sent.push({ ...message, providerMessageId, seq });
    return {
      channel: this.channel,
      provider: this.name,
      providerMessageId,
      costEstimatePkr:
        this.channel === 'whatsapp' ? whatsappCost(message.whatsapp!) : smsCost(message.sms!),
    };
  }

  /** The messages sent to a phone, oldest first. */
  to(phone: string) {
    return this.sent.filter((m) => m.to === phone);
  }
}
