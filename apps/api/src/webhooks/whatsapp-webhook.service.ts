import { createHash } from 'node:crypto';
import { type Db, schema, withSystem } from '@carfax/db';
import type { IncomingReply, StatusUpdate } from '@carfax/messaging';
import { OPT_IN_WORDS, OPT_OUT_WORDS } from '@carfax/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { inArray, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { OtpService } from '../auth/otp.service';
import { DB } from '../db/db.module';
import { type LoginFallback, loginFallbackKey } from '../messaging/messaging.module';
import { QueueService } from '../queue/queue.module';
import { REDIS } from '../redis/redis.module';

const optOutWords = new Set<string>(OPT_OUT_WORDS);
const optInWords = new Set<string>(OPT_IN_WORDS);
/** "Stop.", " stop ", "STOP!" all count; anything longer is a normal message and is ignored. */
const keyword = (text: string) =>
  text
    .trim()
    .replace(/[\s.!۔]+$/u, '')
    .toUpperCase();
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const rank = (status: string) => sql`(case ${sql.raw(`'${status}'`)}::message_status
  when 'queued' then 0 when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 4 end)`;
const currentRank = sql`(case ${schema.messages.status}
  when 'queued' then 0 when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 4 end)`;

/**
 * Delivery updates from WhatsApp (workers/04): sent → delivered → read, or failed. A late or
 * repeated update never moves a message backwards. When WhatsApp couldn't deliver a message (e.g.
 * the number isn't on WhatsApp), it goes again by SMS, once: a login code straight away (the
 * person is waiting), a bill through the messages queue.
 */
@Injectable()
export class WhatsAppWebhookService {
  private readonly logger = new Logger('WhatsAppWebhook');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly otp: OtpService,
    private readonly queue: QueueService,
  ) {}

  async apply(updates: StatusUpdate[]): Promise<{ updated: number }> {
    let updated = 0;
    for (const u of updates) {
      const [row] = await withSystem(this.db, (tx) =>
        tx
          .update(schema.messages)
          .set({
            status: u.status,
            statusAt: u.at,
            ...(u.status === 'failed' && {
              errorCode: u.errorCode ? `whatsapp_${u.errorCode}` : 'whatsapp_failed',
            }),
          })
          .where(
            sql`${schema.messages.providerMessageId} = ${u.providerMessageId} and ${currentRank} < ${rank(u.status)}`,
          )
          .returning(),
      );
      if (!row) continue; // unknown id (another environment), or an old update
      updated++;
      if (u.status === 'failed' && row.channel === 'whatsapp') await this.fallBackToSms(row);
    }
    return { updated };
  }

  private async fallBackToSms(row: typeof schema.messages.$inferSelect) {
    if (row.kind === 'login_code') {
      const saved = await this.redis.getdel(loginFallbackKey(row.providerMessageId!));
      if (!saved) return; // too late (the code has expired anyway), or already resent
      await this.otp.resendBySms(JSON.parse(saved) as LoginFallback).catch((error: Error) => {
        this.logger.warn(`couldn't resend a login code by SMS: ${error.message}`);
      });
      return;
    }
    if (row.kind === 'bill' || row.kind === 'reminder' || row.kind === 'report') {
      const [fallback] = await withSystem(this.db, (tx) =>
        tx
          .insert(schema.messages)
          .values({
            kind: row.kind,
            garageId: row.garageId,
            reminderId: row.reminderId,
            reportOrderId: row.reportOrderId,
            jobId: row.jobId,
            customerId: row.customerId,
            requestedBy: row.requestedBy,
            locale: row.locale,
            fallbackForId: row.id,
          })
          .onConflictDoNothing()
          .returning({ id: schema.messages.id }),
      );
      if (fallback) await this.queue.enqueueMessage(fallback.id);
    }
  }

  /**
   * STOP (or its Urdu words) puts the number on the opt-out list; START takes it off (workers/05).
   * Only the number's hash is stored. Other messages aren't answered or kept.
   */
  async applyReplies(replies: IncomingReply[]): Promise<{ optedOut: number; optedIn: number }> {
    const stop = new Set<string>();
    const start = new Set<string>();
    for (const r of replies) {
      const word = keyword(r.text);
      const hash = sha256(r.from);
      if (optOutWords.has(word)) {
        stop.add(hash);
        start.delete(hash);
      } else if (optInWords.has(word)) {
        start.add(hash);
        stop.delete(hash);
      }
    }
    if (!stop.size && !start.size) return { optedOut: 0, optedIn: 0 };
    await withSystem(this.db, async (tx) => {
      if (stop.size)
        await tx
          .insert(schema.messageOptOuts)
          .values([...stop].map((phoneHash) => ({ phoneHash })))
          .onConflictDoNothing();
      if (start.size)
        await tx
          .delete(schema.messageOptOuts)
          .where(inArray(schema.messageOptOuts.phoneHash, [...start]));
    });
    if (stop.size) this.logger.log(`${stop.size} number(s) opted out of reminders`);
    return { optedOut: stop.size, optedIn: start.size };
  }
}
