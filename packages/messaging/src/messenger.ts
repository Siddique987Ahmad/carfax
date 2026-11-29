import {
  type Channel,
  type ChannelProvider,
  MessagingError,
  type OutgoingMessage,
  type SentMessage,
} from './types';

export interface SendOutcome {
  sent: SentMessage;
  /** Channels tried first that failed (e.g. WhatsApp before the SMS that worked). */
  failures: MessagingError[];
}

/**
 * Sends a message on the first channel that works: WhatsApp first, then SMS (workers/04). The API
 * uses it for login codes (the user is waiting), the workers for bills through the messages queue.
 */
export class Messenger {
  constructor(private readonly providers: Partial<Record<Channel, ChannelProvider>>) {}

  /** The channels that can be used, in order. */
  get channels(): Channel[] {
    return (['whatsapp', 'sms'] as const).filter((c) => this.providers[c]);
  }

  /**
   * @param channels the order to try, default WhatsApp then SMS. Pass ['sms'] to skip WhatsApp
   *   (e.g. WhatsApp reported later that the number isn't on WhatsApp).
   */
  async send(
    message: OutgoingMessage,
    channels: Channel[] = ['whatsapp', 'sms'],
  ): Promise<SendOutcome> {
    const failures: MessagingError[] = [];
    for (const channel of channels) {
      const provider = this.providers[channel];
      const content = channel === 'whatsapp' ? message.whatsapp : message.sms;
      if (!provider || !content) continue;
      try {
        return { sent: await provider.send(message), failures };
      } catch (error) {
        if (!(error instanceof MessagingError)) throw error;
        failures.push(error);
      }
    }
    if (failures.length === 0) {
      throw new MessagingError(
        'No channel can send this message',
        channels[0] ?? 'whatsapp',
        'no_channel',
        false,
      );
    }
    const last = failures.at(-1)!;
    throw new MessagingError(
      `Every channel failed: ${failures.map((f) => f.code).join(', ')}`,
      last.channel,
      last.code,
      failures.some((f) => f.retryable),
    );
  }
}
