import { createHash } from 'node:crypto';
import { schema } from '@carfax/db';
import { QUEUES } from '@carfax/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { messagesToSweep, sendQueuedMessage } from '../src/messages/send';
import { startWorkerTest, until, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});
beforeEach(() => {
  w.memory.whatsapp.failFor.clear();
  w.memory.sms.failFor.clear();
});

let n = 0;
/** A job with priced items for a customer, and a bill queued for it as the API does (api/12). */
async function queuedBill(opts: { phone?: string | null; locale?: 'en' | 'ur' } = {}) {
  const phone =
    opts.phone === undefined ? `+92300${String(1_000_000 + ++n).slice(-7)}` : opts.phone;
  const [customer] = await w.owner
    .insert(schema.customers)
    .values({ garageId: w.garageId, name: 'Bilal', phone })
    .returning();
  const jobId = await w.job(await w.car(), '2026-11-20', 50_000);
  await w.owner
    .update(schema.jobs)
    .set({ customerId: customer!.id, regNo: 'LEA1234' })
    .where(eq(schema.jobs.id, jobId));
  await w.owner.insert(schema.jobItems).values([
    { jobId, workType: 'oil_change', partPricePkr: 7800, labourPricePkr: 700 },
    { jobId, workType: 'tuning', labourPricePkr: 2000 },
  ]);
  const [message] = await w.owner
    .insert(schema.messages)
    .values({
      kind: 'bill',
      garageId: w.garageId,
      jobId,
      customerId: customer!.id,
      requestedBy: w.userId,
      locale: opts.locale ?? 'en',
    })
    .returning();
  return { message: message!, phone, jobId };
}
const row = async (id: string) =>
  (await w.owner.select().from(schema.messages).where(eq(schema.messages.id, id)))[0]!;
const send = (id: string, lastTry = true) =>
  sendQueuedMessage(w.deps.db, w.deps.messenger, id, {
    publicWebUrl: 'https://carfax.test',
    lastTry,
  });

describe('a queued bill', () => {
  it('goes out on WhatsApp through the queue, with a working bill link, and is logged with its cost', async () => {
    const { message, phone, jobId } = await queuedBill();
    await w.queues.enqueue(
      QUEUES.messages,
      'send',
      { messageId: message.id },
      { jobId: message.id },
    );
    const sent = await until(async () => {
      const r = await row(message.id);
      return r.status === 'sent' ? r : undefined;
    });
    const [delivered] = w.memory.whatsapp.to(phone!);
    expect(sent).toMatchObject({
      channel: 'whatsapp',
      provider: 'memory',
      providerMessageId: delivered!.providerMessageId,
      costEstimatePkr: 2,
    });
    const params = (
      delivered!.whatsapp!.components[0] as { parameters: { text: string }[] }
    ).parameters.map((p) => p.text);
    expect(params.slice(0, 5)).toEqual([
      'Test Motors',
      'Toyota Corolla',
      'LEA1234',
      '2026-11-20',
      '10,500',
    ]);
    const token = params[5]!.match(/^https:\/\/carfax\.test\/b\/([\w-]+)$/)![1]!;
    const [billSend] = await w.owner
      .select()
      .from(schema.billSends)
      .where(eq(schema.billSends.id, sent.billSendId!));
    expect(billSend).toMatchObject({ jobId, method: 'cloud_api', sentBy: w.userId });
    expect(billSend!.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('goes by SMS when WhatsApp refuses the number; the WhatsApp attempt is logged too', async () => {
    const { message, phone } = await queuedBill({ locale: 'ur' });
    w.memory.whatsapp.failFor.set(phone!, { code: 'whatsapp_131026', retryable: false });
    expect(await send(message.id)).toEqual({ status: 'sent', channel: 'sms' });
    expect(w.memory.sms.to(phone!)[0]!.sms).toMatch(
      /^Test Motors: Toyota Corolla \(LEA1234\) کا بل، کل رقم 10,500 روپے/,
    );
    const sent = await row(message.id);
    expect(sent).toMatchObject({ status: 'sent', channel: 'sms' });
    expect(await row(sent.fallbackForId!)).toMatchObject({
      status: 'failed',
      channel: 'whatsapp',
      errorCode: 'whatsapp_131026',
      kind: 'bill',
    });
  });

  it('an SMS fallback (WhatsApp failed later, by webhook) skips WhatsApp', async () => {
    const original = await queuedBill();
    // As the API's webhook handler queues it: the same bill, linked to the message that failed.
    const { kind, garageId, jobId, customerId, requestedBy, locale } = original.message;
    const [fallback] = await w.owner
      .insert(schema.messages)
      .values({
        kind,
        garageId,
        jobId,
        customerId,
        requestedBy,
        locale,
        fallbackForId: original.message.id,
      })
      .returning();
    expect(await send(fallback!.id)).toEqual({ status: 'sent', channel: 'sms' });
    expect(w.memory.whatsapp.to(original.phone!)).toEqual([]);
  });

  it('a retryable failure is retried by the queue, and recorded on the last try', async () => {
    const { message, phone } = await queuedBill();
    w.memory.whatsapp.failFor.set(phone!, { code: 'whatsapp_130429', retryable: true });
    w.memory.sms.failFor.set(phone!, { code: 'sms_network', retryable: true });
    await expect(send(message.id, false)).rejects.toMatchObject({ retryable: true });
    expect((await row(message.id)).status).toBe('queued');
    expect(await send(message.id, true)).toEqual({ status: 'failed', errorCode: 'sms_network' });
    expect(await row(message.id)).toMatchObject({
      status: 'failed',
      errorCode: 'sms_network',
      channel: 'sms',
    });
  });

  it('is sent once; a customer without a phone is a recorded failure, not a retry', async () => {
    const { message } = await queuedBill();
    await send(message.id);
    expect(await send(message.id)).toEqual({ status: 'skipped', reason: 'not_queued' });
    const noPhone = await queuedBill({ phone: null });
    expect(await send(noPhone.message.id)).toEqual({
      status: 'failed',
      errorCode: 'no_customer_phone',
    });
  });
});

describe('the message sweeper', () => {
  it('finds messages still queued after 5 minutes, and its run sends them', async () => {
    const old = await queuedBill();
    const fresh = await queuedBill();
    await w.owner
      .update(schema.messages)
      .set({ createdAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(schema.messages.id, old.message.id));
    const found = await messagesToSweep(w.deps.db);
    expect(found).toContain(old.message.id);
    expect(found).not.toContain(fresh.message.id);
    await w.queues.enqueue(QUEUES.messages, 'sweep', {}, { jobId: 'sweep-test' });
    await until(async () => (await row(old.message.id)).status === 'sent');
  });
});

describe('a dispute result (admin/19)', () => {
  it('goes to the owner with the outcome and the team’s note', async () => {
    const phone = `+92300${String(1_000_000 + ++n).slice(-7)}`;
    const [owner] = await w.owner.insert(schema.users).values({ phone }).returning();
    const carId = await w.car();
    const [d] = await w.owner
      .insert(schema.disputes)
      .values({
        carId,
        userId: owner!.id,
        message: 'This visit is not mine',
        status: 'fixed',
        resolutionNote: 'The garage typed the wrong plate; removed.',
        resolvedAt: new Date(),
      })
      .returning();
    const [message] = await w.owner
      .insert(schema.messages)
      .values({ kind: 'dispute_result', disputeId: d!.id, userId: owner!.id })
      .returning();
    expect(await send(message!.id)).toMatchObject({ status: 'sent', channel: 'whatsapp' });
    const [delivered] = w.memory.whatsapp.to(phone);
    expect(delivered!.whatsapp!.name).toBe('carfax_dispute_result');
    const params = (
      delivered!.whatsapp!.components[0] as { parameters: { text: string }[] }
    ).parameters.map((p) => p.text);
    expect(params.slice(2)).toEqual([
      'We checked it and corrected the record.',
      'The garage typed the wrong plate; removed.',
    ]);
  });
});
