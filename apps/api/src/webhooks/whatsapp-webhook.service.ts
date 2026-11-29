import { type Db, schema, withSystem } from '@carfax/db';
import type { StatusUpdate } from '@carfax/messaging';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { OtpService } from '../auth/otp.service';
import { DB } from '../db/db.module';
import { type LoginFallback, loginFallbackKey } from '../messaging/messaging.module';
import { QueueService } from '../queue/queue.module';
import { REDIS } from '../redis/redis.module';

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
    if (row.kind === 'bill') {
      const [fallback] = await withSystem(this.db, (tx) =>
        tx
          .insert(schema.messages)
          .values({
            kind: 'bill',
            garageId: row.garageId,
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
}
