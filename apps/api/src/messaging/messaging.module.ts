import type { AuthAudience } from '@carfax/shared';
import { type Db, schema, withSystem } from '@carfax/db';
import type { Locale } from '@carfax/i18n';
import {
  type Channel,
  createMessaging,
  loginCodeIn,
  loginCodeMessage,
  type MessagingSetup,
  MessagingError,
} from '@carfax/messaging';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type Redis from 'ioredis';
import { getConfig } from '../config';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { REDIS } from '../redis/redis.module';

/** How long a sent WhatsApp login code can still be replaced by SMS (codes expire in 5 minutes). */
export const LOGIN_FALLBACK_SECONDS = 10 * 60;

/** What the webhook needs to resend a login code by SMS when WhatsApp reports it undeliverable. */
export interface LoginFallback {
  phone: string;
  audience: AuthAudience;
  locale: Locale;
  messageId: string;
}
export const loginFallbackKey = (providerMessageId: string) => `msg-fallback:${providerMessageId}`;

/**
 * Sends login codes (api/03) through @carfax/messaging (workers/04): WhatsApp first, SMS when
 * WhatsApp refuses. The user is waiting, so this happens in the request, not in a queue. Every
 * attempt goes in the `messages` log, without the phone number.
 */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger('Messaging');
  readonly setup: MessagingSetup = createMessaging(getConfig());

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async sendLoginCode(
    phone: string,
    code: string,
    opts: {
      audience: AuthAudience;
      locale?: Locale;
      /** e.g. ['sms'] for "send by SMS instead", or after WhatsApp couldn't deliver. */
      channels?: Channel[];
      fallbackForId?: string;
    },
  ): Promise<void> {
    const locale = opts.locale ?? 'en';
    const message = loginCodeMessage(phone, code, locale);
    const [user] = await withSystem(this.db, (tx) =>
      tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.phone, phone)),
    );
    const base = { kind: 'login_code', userId: user?.id ?? null, locale } as const;

    let outcome;
    try {
      outcome = await this.setup.messenger.send(message, opts.channels);
    } catch (error) {
      if (!(error instanceof MessagingError)) throw error;
      await this.log([
        {
          ...base,
          status: 'failed',
          channel: error.channel,
          errorCode: error.code,
          fallbackForId: opts.fallbackForId,
        },
      ]);
      this.logger.error(`couldn't send a login code: ${error.message}`);
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        503,
        "Couldn't send the code right now; try again in a minute",
      );
    }

    // A WhatsApp attempt that failed first, then the message that went out (its fallback).
    const failedFirst = outcome.failures.at(-1);
    const [failedRow] = failedFirst
      ? await this.log([
          {
            ...base,
            status: 'failed',
            channel: failedFirst.channel,
            errorCode: failedFirst.code,
            fallbackForId: opts.fallbackForId,
          },
        ])
      : [];
    const [sentRow] = await this.log([
      {
        ...base,
        status: 'sent',
        channel: outcome.sent.channel,
        provider: outcome.sent.provider,
        providerMessageId: outcome.sent.providerMessageId,
        costEstimatePkr: outcome.sent.costEstimatePkr,
        fallbackForId: failedRow?.id ?? opts.fallbackForId,
      },
    ]);

    // WhatsApp may still report "not on WhatsApp" later, by webhook: keep what an SMS resend needs.
    if (outcome.sent.channel === 'whatsapp' && outcome.sent.providerMessageId) {
      const fallback: LoginFallback = {
        phone,
        audience: opts.audience,
        locale,
        messageId: sentRow!.id,
      };
      await this.redis.set(
        loginFallbackKey(outcome.sent.providerMessageId),
        JSON.stringify(fallback),
        'EX',
        LOGIN_FALLBACK_SECONDS,
      );
    }
  }

  private log(rows: (typeof schema.messages.$inferInsert)[]) {
    const now = new Date();
    return withSystem(this.db, (tx) =>
      tx
        .insert(schema.messages)
        .values(rows.map((r) => ({ statusAt: now, ...r })))
        .returning({ id: schema.messages.id }),
    );
  }

  /** Tests (MESSAGING_PROVIDER=memory): the last login code "sent" to a phone, on any channel. */
  lastCode(phone: string): string | undefined {
    const memory = this.setup.memory;
    if (!memory) return undefined;
    const all = [...memory.whatsapp.to(phone), ...memory.sms.to(phone)].sort(
      (a, b) => a.seq - b.seq,
    );
    const last = all.at(-1);
    return last ? loginCodeIn(last) : undefined;
  }
}

@Global()
@Module({ providers: [MessagingService], exports: [MessagingService] })
export class MessagingModule {}
