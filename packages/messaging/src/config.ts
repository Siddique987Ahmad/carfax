import { z } from 'zod';
import { ConsoleProvider, MemoryProvider } from './local';
import { Messenger } from './messenger';
import { HttpSmsProvider } from './sms';
import type { ChannelProvider } from './types';
import { WhatsAppCloudProvider } from './whatsapp';

const optional = z
  .string()
  .optional()
  .transform((v) => v || undefined);

/**
 * The messaging environment variables, shared by the API and the workers (workers/04). Add these
 * fields to an app's config schema and check it with `checkMessagingConfig`.
 */
export const messagingEnv = {
  /**
   * console: print messages (local development). memory: keep them (tests). live: WhatsApp Cloud
   * API and/or the SMS gateway, as configured below. Production refuses console and memory.
   */
  MESSAGING_PROVIDER: z.enum(['console', 'memory', 'live']).default('console'),
  WHATSAPP_PHONE_NUMBER_ID: optional,
  WHATSAPP_ACCESS_TOKEN: optional,
  WHATSAPP_API_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/)
    .default('v26.0'),
  /** Only the API, for the delivery webhook. */
  WHATSAPP_APP_SECRET: optional,
  WHATSAPP_VERIFY_TOKEN: optional,
  /** See HttpSmsOptions in sms.ts. */
  SMS_URL: optional,
  SMS_BODY: optional,
  SMS_API_KEY: optional,
  SMS_SENDER: optional,
  SMS_SUCCESS_PATTERN: optional,
  SMS_ID_PATTERN: optional,
};
export type MessagingConfig = z.output<z.ZodObject<typeof messagingEnv>>;

/** Problems with the messaging settings, as [field, message] pairs (empty when fine). */
export function checkMessagingConfig(
  c: MessagingConfig & { NODE_ENV?: string },
): [string, string][] {
  const problems: [string, string][] = [];
  if (c.NODE_ENV === 'production' && c.MESSAGING_PROVIDER !== 'live') {
    problems.push([
      'MESSAGING_PROVIDER',
      'console/memory would never deliver messages in production',
    ]);
  }
  if (c.MESSAGING_PROVIDER === 'live') {
    const whatsapp = c.WHATSAPP_PHONE_NUMBER_ID && c.WHATSAPP_ACCESS_TOKEN;
    if (!whatsapp && !c.SMS_URL)
      problems.push(['MESSAGING_PROVIDER', 'live needs WHATSAPP_* or SMS_URL']);
    if (!!c.WHATSAPP_PHONE_NUMBER_ID !== !!c.WHATSAPP_ACCESS_TOKEN) {
      problems.push([
        'WHATSAPP_ACCESS_TOKEN',
        'set both WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN',
      ]);
    }
  }
  for (const name of ['SMS_SUCCESS_PATTERN', 'SMS_ID_PATTERN'] as const) {
    try {
      if (c[name]) new RegExp(c[name]);
    } catch {
      problems.push([name, 'not a valid regular expression']);
    }
  }
  return problems;
}

export interface MessagingSetup {
  messenger: Messenger;
  /** Set for MESSAGING_PROVIDER=memory: what was "sent", per channel. */
  memory?: { whatsapp: MemoryProvider; sms: MemoryProvider };
}

/** The messenger the settings describe. */
export function createMessaging(
  c: Pick<MessagingConfig, 'MESSAGING_PROVIDER'> & Partial<MessagingConfig>,
): MessagingSetup {
  if (c.MESSAGING_PROVIDER === 'memory') {
    const memory = { whatsapp: new MemoryProvider('whatsapp'), sms: new MemoryProvider('sms') };
    return { messenger: new Messenger(memory), memory };
  }
  if (c.MESSAGING_PROVIDER === 'console') {
    // One console channel: prints the SMS text (the login code) rather than the template JSON.
    return { messenger: new Messenger({ sms: new ConsoleProvider('sms') }) };
  }
  const providers: { whatsapp?: ChannelProvider; sms?: ChannelProvider } = {};
  if (c.WHATSAPP_PHONE_NUMBER_ID && c.WHATSAPP_ACCESS_TOKEN) {
    providers.whatsapp = new WhatsAppCloudProvider({
      phoneNumberId: c.WHATSAPP_PHONE_NUMBER_ID,
      accessToken: c.WHATSAPP_ACCESS_TOKEN,
      apiVersion: c.WHATSAPP_API_VERSION,
    });
  }
  if (c.SMS_URL) {
    providers.sms = new HttpSmsProvider({
      url: c.SMS_URL,
      body: c.SMS_BODY,
      apiKey: c.SMS_API_KEY,
      sender: c.SMS_SENDER,
      successPattern: c.SMS_SUCCESS_PATTERN ? new RegExp(c.SMS_SUCCESS_PATTERN) : undefined,
      idPattern: c.SMS_ID_PATTERN ? new RegExp(c.SMS_ID_PATTERN) : undefined,
    });
  }
  return { messenger: new Messenger(providers) };
}

/** The 6-digit code in a login-code message (memory provider, tests). */
export function loginCodeIn(message: {
  whatsapp?: { components: unknown[] };
  sms?: string;
}): string | undefined {
  const body = message.whatsapp?.components[0] as { parameters?: { text?: string }[] } | undefined;
  return body?.parameters?.[0]?.text ?? message.sms?.match(/\b\d{6}\b/)?.[0];
}
