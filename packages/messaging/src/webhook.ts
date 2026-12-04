import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Checks Meta's `X-Hub-Signature-256: sha256=<hex>`: an HMAC-SHA256 of the raw body with the app secret. */
export function verifyWebhookSignature(
  rawBody: Buffer,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!header?.startsWith('sha256=') || !appSecret) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const DELIVERY_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface StatusUpdate {
  providerMessageId: string;
  status: DeliveryStatus;
  at: Date;
  /** WhatsApp error code on `failed`, e.g. 131026 (not on WhatsApp). */
  errorCode: number | null;
}

const Status = z
  .object({
    id: z.string().min(1),
    status: z.string(),
    timestamp: z.string().regex(/^\d+$/),
    errors: z.array(z.object({ code: z.number() }).loose()).optional(),
  })
  .loose();
const Payload = z
  .object({
    entry: z.array(
      z
        .object({
          changes: z.array(
            z
              .object({
                value: z
                  .object({
                    statuses: z.array(z.unknown()).optional(),
                    messages: z.array(z.unknown()).optional(),
                  })
                  .loose(),
              })
              .loose(),
          ),
        })
        .loose(),
    ),
  })
  .loose();

/**
 * The delivery updates in a WhatsApp webhook (entry[].changes[].value.statuses[]). Anything else
 * (incoming messages, unknown statuses, malformed entries) is skipped, never an error: Meta retries
 * failed deliveries for days.
 */
export function parseStatusUpdates(payload: unknown): StatusUpdate[] {
  const parsed = Payload.safeParse(payload);
  if (!parsed.success) return [];
  const updates: StatusUpdate[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      for (const raw of change.value.statuses ?? []) {
        const s = Status.safeParse(raw);
        if (!s.success) continue;
        // 'played' (voice messages) counts as read.
        const status = s.data.status === 'played' ? 'read' : s.data.status;
        if (!(DELIVERY_STATUSES as readonly string[]).includes(status)) continue;
        updates.push({
          providerMessageId: s.data.id,
          status: status as DeliveryStatus,
          at: new Date(Number(s.data.timestamp) * 1000),
          errorCode: s.data.errors?.[0]?.code ?? null,
        });
      }
    }
  }
  return updates;
}

export interface IncomingReply {
  /** '+923XXXXXXXXX' (WhatsApp sends '923…' without the plus). */
  from: string;
  /** The text, or a quick-reply button's label. */
  text: string;
}

const Incoming = z
  .object({
    from: z.string().regex(/^\d{8,15}$/),
    type: z.string(),
    text: z.object({ body: z.string() }).loose().optional(),
    button: z.object({ text: z.string() }).loose().optional(),
  })
  .loose();

/**
 * Messages customers sent to the platform's WhatsApp number (entry[].changes[].value.messages[]):
 * text and quick-reply buttons only, for STOP / START (workers/05). Like statuses, anything else is
 * skipped, never an error.
 */
export function parseIncomingReplies(payload: unknown): IncomingReply[] {
  const parsed = Payload.safeParse(payload);
  if (!parsed.success) return [];
  const replies: IncomingReply[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      for (const raw of change.value.messages ?? []) {
        const m = Incoming.safeParse(raw);
        if (!m.success) continue;
        const text = m.data.type === 'button' ? m.data.button?.text : m.data.text?.body;
        if (text === undefined) continue;
        replies.push({ from: `+${m.data.from}`, text });
      }
    }
  }
  return replies;
}

/** Order of statuses: a late "delivered" must not overwrite "read". */
export const STATUS_RANK: Record<DeliveryStatus | 'queued', number> = {
  queued: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

/** WhatsApp errors after which the SMS fallback is worth trying (not on WhatsApp, can't deliver). */
export const FALLBACK_TO_SMS_CODES = new Set([131026, 131049, 131048]);
