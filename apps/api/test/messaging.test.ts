import { createHmac } from 'node:crypto';
import { schema } from '@carfax/db';
import type { MemoryProvider } from '@carfax/messaging';
import { QUEUES } from '@carfax/queue';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MessagingService } from '../src/messaging/messaging.module';
import { QueueService } from '../src/queue/queue.module';
import {
  createCar,
  createCustomer,
  createGarage,
  createJob,
  createUser,
  nextPhone,
} from './factories';
import { startTestApp, type TestApp } from './harness';

const APP_SECRET = 'test-whatsapp-app-secret';
const VERIFY_TOKEN = 'test-verify-token';

let t: TestApp;
let whatsapp: MemoryProvider;
let sms: MemoryProvider;
beforeAll(async () => {
  t = await startTestApp({
    env: { WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN },
  });
  ({ whatsapp, sms } = t.app.get(MessagingService).setup.memory!);
});
afterAll(async () => {
  await t?.close();
});
beforeEach(() => {
  whatsapp.failFor.clear();
  sms.failFor.clear();
});

const requestCode = (phone: string, extra: object = {}) =>
  t.http.post('/v1/auth/otp/request').send({ phone, audience: 'garage', ...extra });
const signIn = (phone: string, code: string) =>
  t.http.post('/v1/auth/otp/verify').send({ phone, audience: 'garage', code });
const loginMessages = async (userId: string) =>
  t.db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.userId, userId), eq(schema.messages.kind, 'login_code')))
    .orderBy(schema.messages.createdAt);

/** A webhook delivery, signed like Meta signs it. */
function webhook(statuses: object[], secret = APP_SECRET) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', statuses } }],
      },
    ],
  });
  return t.http
    .post('/v1/webhooks/whatsapp')
    .set('content-type', 'application/json')
    .set('x-hub-signature-256', `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
    .send(body);
}
const status = (id: string, s: string, extra: object = {}) => ({
  id,
  status: s,
  timestamp: String(Math.floor(Date.now() / 1000)),
  ...extra,
});

describe('login codes', () => {
  it('go on WhatsApp first, logged with their cost and without the phone number', async () => {
    const user = await createUser(t.db);
    await requestCode(user.phone).expect(200);
    const [sent] = whatsapp.to(user.phone);
    expect(sent!.whatsapp).toMatchObject({
      name: 'carfax_login_code',
      category: 'authentication',
      language: 'en',
    });
    expect(sms.to(user.phone)).toEqual([]);
    const [row] = await loginMessages(user.id);
    expect(row).toMatchObject({
      status: 'sent',
      channel: 'whatsapp',
      provider: 'memory',
      costEstimatePkr: 2,
    });
    expect(row!.providerMessageId).toBe(sent!.providerMessageId);
    expect(JSON.stringify(row)).not.toContain(user.phone.slice(3));
    await signIn(user.phone, t.lastCode(user.phone)!).expect(200);
  });

  it('go by SMS when WhatsApp refuses the number, and the SMS code signs in', async () => {
    const user = await createUser(t.db);
    whatsapp.failFor.set(user.phone, { code: 'whatsapp_131026', retryable: false });
    await requestCode(user.phone).expect(200);
    expect(sms.to(user.phone)[0]!.sms).toMatch(/^\d{6} is your Carfax code/);
    const [failed, sent] = await loginMessages(user.id);
    expect(failed).toMatchObject({
      status: 'failed',
      channel: 'whatsapp',
      errorCode: 'whatsapp_131026',
    });
    expect(sent).toMatchObject({ status: 'sent', channel: 'sms', fallbackForId: failed!.id });
    await signIn(user.phone, t.lastCode(user.phone)!).expect(200);
  });

  it('"send by SMS instead" skips WhatsApp, in Urdu when asked', async () => {
    const phone = nextPhone();
    await requestCode(phone, { channel: 'sms', language: 'ur' }).expect(200);
    expect(whatsapp.to(phone)).toEqual([]);
    expect(sms.to(phone)[0]!.sms).toContain('آپ کا Carfax کوڈ ہے');
  });

  it('when no channel works, the request fails with 503 and the failure is logged', async () => {
    const user = await createUser(t.db);
    whatsapp.failFor.set(user.phone, { code: 'whatsapp_130429', retryable: true });
    sms.failFor.set(user.phone, { code: 'sms_http_503', retryable: true });
    const res = await requestCode(user.phone).expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(await loginMessages(user.id)).toMatchObject([
      { status: 'failed', channel: 'sms', errorCode: 'sms_http_503' },
    ]);
  });
});

describe('the WhatsApp webhook', () => {
  it("answers Meta's verification only with the right token", async () => {
    const ok = await t.http
      .get('/v1/webhooks/whatsapp')
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': VERIFY_TOKEN,
        'hub.challenge': '1158201444',
      })
      .expect(200);
    expect(ok.text).toBe('1158201444');
    await t.http
      .get('/v1/webhooks/whatsapp')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' })
      .expect(403);
  });

  it('refuses a delivery that Meta did not sign', async () => {
    await webhook([], 'not-the-app-secret').expect(401);
    await t.http.post('/v1/webhooks/whatsapp').send({ entry: [] }).expect(401);
  });

  it('records delivery and read, never going backwards, and ignores unknown messages', async () => {
    const user = await createUser(t.db);
    await requestCode(user.phone).expect(200);
    const id = whatsapp.to(user.phone)[0]!.providerMessageId;
    expect(
      (await webhook([status(id, 'delivered'), status('wamid.unknown', 'read')]).expect(200)).body,
    ).toEqual({ updated: 1 });
    await webhook([status(id, 'read')]).expect(200);
    await webhook([status(id, 'delivered')]).expect(200); // a late duplicate
    const [row] = await loginMessages(user.id);
    expect(row!.status).toBe('read');
  });

  it('when WhatsApp later says it could not deliver a code, a new code goes by SMS, once', async () => {
    const user = await createUser(t.db);
    await requestCode(user.phone).expect(200);
    const whatsappCode = t.lastCode(user.phone)!;
    const id = whatsapp.to(user.phone)[0]!.providerMessageId;
    const failed = status(id, 'failed', {
      errors: [{ code: 131026, title: 'Message undeliverable' }],
    });
    await webhook([failed]).expect(200);
    await webhook([failed]).expect(200); // Meta retries deliveries
    expect(sms.to(user.phone)).toHaveLength(1);
    const smsCode = t.lastCode(user.phone)!;
    const [first, resent] = await loginMessages(user.id);
    expect(first).toMatchObject({ status: 'failed', errorCode: 'whatsapp_131026' });
    expect(resent).toMatchObject({ status: 'sent', channel: 'sms', fallbackForId: first!.id });
    if (smsCode !== whatsappCode) await signIn(user.phone, whatsappCode).expect(400); // replaced
    await signIn(user.phone, smsCode).expect(200);
  });
});

describe('bills through the Cloud API', () => {
  async function cloudGarageJob() {
    const g = await createGarage(t.db, { name: 'Cloud Motors' });
    await t.db
      .update(schema.garages)
      .set({ billSendMethod: 'cloud_api' })
      .where(eq(schema.garages.id, g.garage.id));
    const customer = await createCustomer(t.db, g.garage.id, { name: 'Bilal' });
    const { car } = await createCar(t.db);
    const job = await createJob(t.db, {
      garageId: g.garage.id,
      carId: car.id,
      createdBy: g.owner.id,
      customerId: customer.id,
    });
    const http = (await t.asUser(g.owner.phone)).http;
    return { g, job, http };
  }
  const queue = () => t.app.get(QueueService).client.queue(QUEUES.messages);

  it('a garage on the Cloud API gets its bill queued for sending, not a wa.me link', async () => {
    const { g, job, http } = await cloudGarageJob();
    const res = await http
      .post(`/v1/jobs/${job.id}/send-bill`)
      .send({ language: 'ur' })
      .expect(200);
    expect(res.body).toMatchObject({ method: 'cloud_api', status: 'queued', sendsToday: 1 });
    expect(res.body.shareLink).toBeUndefined();
    const [row] = await t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, res.body.messageId));
    expect(row).toMatchObject({
      kind: 'bill',
      status: 'queued',
      garageId: g.garage.id,
      jobId: job.id,
      requestedBy: g.owner.id,
      locale: 'ur',
    });
    expect((await queue().getJob(res.body.messageId))?.data).toEqual({
      messageId: res.body.messageId,
    });
  });

  it('counts towards the 3 sends a day', async () => {
    const { job, http } = await cloudGarageJob();
    for (let i = 0; i < 3; i++)
      await http.post(`/v1/jobs/${job.id}/send-bill`).send({}).expect(200);
    await http.post(`/v1/jobs/${job.id}/send-bill`).send({}).expect(429);
  });

  it('a bill WhatsApp could not deliver is queued again for SMS, once', async () => {
    const { job, http } = await cloudGarageJob();
    const { body } = await http.post(`/v1/jobs/${job.id}/send-bill`).send({}).expect(200);
    // What the worker does when WhatsApp accepts it (workers/04, tested there).
    await t.db
      .update(schema.messages)
      .set({
        status: 'sent',
        channel: 'whatsapp',
        provider: 'whatsapp_cloud',
        providerMessageId: `wamid.bill-${body.messageId}`,
      })
      .where(eq(schema.messages.id, body.messageId));
    const failed = status(`wamid.bill-${body.messageId}`, 'failed', { errors: [{ code: 131026 }] });
    await webhook([failed]).expect(200);
    await webhook([failed]).expect(200);
    const fallbacks = await t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.fallbackForId, body.messageId));
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]).toMatchObject({ kind: 'bill', status: 'queued', jobId: job.id });
    expect(await queue().getJob(fallbacks[0]!.id)).toBeDefined();
    // The fallback is the same request, so it doesn't use up one of the day's 3 sends.
    expect(
      (await http.post(`/v1/jobs/${job.id}/send-bill`).send({}).expect(200)).body.sendsToday,
    ).toBe(2);
  });
});
