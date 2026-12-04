import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  billMessage,
  HttpSmsProvider,
  loginCodeMessage,
  MemoryProvider,
  Messenger,
  MessagingError,
  parseIncomingReplies,
  parseStatusUpdates,
  reminderMessage,
  smsSegments,
  templateParam,
  verifyWebhookSignature,
  WhatsAppCloudProvider,
} from '../src/index';

const phone = '+923001234567';

/** A fake fetch that records requests and answers with the given status and body. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const failing = (async () => {
  throw new TypeError('fetch failed');
}) as unknown as typeof fetch;

describe('WhatsApp Cloud API', () => {
  const provider = (f: typeof fetch) =>
    new WhatsAppCloudProvider({
      phoneNumberId: '1234',
      accessToken: 'token-abc',
      apiVersion: 'v26.0',
      fetch: f,
    });

  it('sends the login code as an authentication template with the copy-code button', async () => {
    const { fn, calls } = fakeFetch(200, {
      messages: [{ id: 'wamid.ABC', message_status: 'accepted' }],
    });
    const sent = await provider(fn).send(loginCodeMessage(phone, '042917', 'ur'));
    expect(sent).toEqual({
      channel: 'whatsapp',
      provider: 'whatsapp_cloud',
      providerMessageId: 'wamid.ABC',
      costEstimatePkr: 2,
    });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v26.0/1234/messages');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer token-abc',
    );
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '923001234567',
      type: 'template',
      template: {
        name: 'carfax_login_code',
        language: { code: 'ur' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '042917' }] },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: '042917' }],
          },
        ],
      },
    });
  });

  it('"not on WhatsApp" is final; rate limits and outages are retryable; errors never carry the phone', async () => {
    const notOnWhatsApp = fakeFetch(400, {
      error: {
        code: 131026,
        message: '(#131026) Message undeliverable',
        error_data: { details: `to ${phone}` },
      },
    });
    const error = await provider(notOnWhatsApp.fn)
      .send(loginCodeMessage(phone, '111111'))
      .catch((e) => e);
    expect(error).toBeInstanceOf(MessagingError);
    expect(error).toMatchObject({ code: 'whatsapp_131026', retryable: false, channel: 'whatsapp' });
    expect(error.message).not.toContain('3001234567');

    const limited = await provider(fakeFetch(400, { error: { code: 130429 } }).fn)
      .send(loginCodeMessage(phone, '1'))
      .catch((e) => e);
    expect(limited).toMatchObject({ code: 'whatsapp_130429', retryable: true });
    const down = await provider(fakeFetch(503, 'Service Unavailable').fn)
      .send(loginCodeMessage(phone, '1'))
      .catch((e) => e);
    expect(down).toMatchObject({ code: 'whatsapp_http_503', retryable: true });
    const offline = await provider(failing)
      .send(loginCodeMessage(phone, '1'))
      .catch((e) => e);
    expect(offline).toMatchObject({ code: 'whatsapp_network', retryable: true });
  });
});

describe('HTTP SMS gateway', () => {
  const options = {
    url: 'https://sms.example.pk/send?key={apiKey}&mask={sender}&to={to_local}&msg={text}',
    apiKey: 'secret key',
    sender: 'CARFAX',
    successPattern: /^OK/,
    idPattern: /^OK:(\w+)/,
  };

  it('fills the URL (encoded), and reads the confirmation and id from the reply', async () => {
    const { fn, calls } = fakeFetch(200, 'OK:abc123');
    const sent = await new HttpSmsProvider({ ...options, fetch: fn }).send(
      loginCodeMessage(phone, '042917'),
    );
    expect(calls[0]!.url).toBe(
      'https://sms.example.pk/send?key=secret%20key&mask=CARFAX&to=03001234567&msg=' +
        encodeURIComponent(
          '042917 is your Carfax code. It expires in 5 minutes. Never share it with anyone.',
        ),
    );
    expect(sent).toEqual({
      channel: 'sms',
      provider: 'sms_http',
      providerMessageId: 'abc123',
      costEstimatePkr: 0.6,
    });
  });

  it('a form POST when a body is configured', async () => {
    const { fn, calls } = fakeFetch(200, 'OK');
    await new HttpSmsProvider({
      ...options,
      url: 'https://sms.example.pk/send',
      body: 'to={to}&text={text}',
      fetch: fn,
    }).send(loginCodeMessage(phone, '1'));
    expect(calls[0]!.init.method).toBe('POST');
    expect(String(calls[0]!.init.body)).toMatch(/^to=923001234567&text=1%20is%20your/);
  });

  it('a 200 without the confirmation is a refusal; errors never contain the URL, key or number', async () => {
    const refused = await new HttpSmsProvider({
      ...options,
      fetch: fakeFetch(200, 'ERROR: low balance').fn,
    })
      .send(loginCodeMessage(phone, '1'))
      .catch((e) => e);
    expect(refused).toMatchObject({ code: 'sms_rejected', retryable: false });
    const offline = await new HttpSmsProvider({ ...options, fetch: failing })
      .send(loginCodeMessage(phone, '1'))
      .catch((e) => e);
    expect(offline).toMatchObject({ code: 'sms_network', retryable: true });
    for (const e of [refused, offline]) expect(e.message).not.toMatch(/secret|3001234567|example/);
  });
});

describe('WhatsApp first, SMS fallback', () => {
  it('uses WhatsApp when it works, SMS when WhatsApp refuses, and says why', async () => {
    const whatsapp = new MemoryProvider('whatsapp');
    const sms = new MemoryProvider('sms');
    const messenger = new Messenger({ whatsapp, sms });
    expect((await messenger.send(loginCodeMessage(phone, '1'))).sent.channel).toBe('whatsapp');

    whatsapp.failFor.set(phone, { code: 'whatsapp_131026', retryable: false });
    const outcome = await messenger.send(loginCodeMessage(phone, '2'));
    expect(outcome.sent.channel).toBe('sms');
    expect(outcome.failures.map((f) => f.code)).toEqual(['whatsapp_131026']);
    expect(sms.to(phone).map((m) => m.sms)).toEqual([
      expect.stringContaining('2 is your Carfax code'),
    ]);
  });

  it('can skip WhatsApp; when every channel fails the error says whether to retry', async () => {
    const whatsapp = new MemoryProvider('whatsapp');
    const sms = new MemoryProvider('sms');
    const messenger = new Messenger({ whatsapp, sms });
    expect((await messenger.send(loginCodeMessage(phone, '3'), ['sms'])).sent.channel).toBe('sms');
    expect(whatsapp.sent).toHaveLength(0);

    whatsapp.failFor.set(phone, { code: 'whatsapp_130429', retryable: true });
    sms.failFor.set(phone, { code: 'sms_rejected', retryable: false });
    await expect(messenger.send(loginCodeMessage(phone, '4'))).rejects.toMatchObject({
      code: 'sms_rejected',
      retryable: true,
    });
    await expect(new Messenger({}).send(loginCodeMessage(phone, '5'))).rejects.toMatchObject({
      code: 'no_channel',
    });
  });
});

describe('templates and texts', () => {
  it('a bill template has one flat parameter per value, in template order', () => {
    const msg = billMessage(phone, {
      garage: 'Ali   Motors\nGulberg',
      car: 'Toyota Corolla',
      plate: 'LEA1234',
      date: '2026-11-20',
      totalPkr: 8500,
      link: 'https://carfax.pk/b/tok',
    });
    const params = (
      msg.whatsapp!.components[0] as { parameters: { text: string }[] }
    ).parameters.map((p) => p.text);
    expect(params).toEqual([
      'Ali Motors Gulberg',
      'Toyota Corolla',
      'LEA1234',
      '2026-11-20',
      '8,500',
      'https://carfax.pk/b/tok',
    ]);
    expect(msg.whatsapp).toMatchObject({
      name: 'carfax_bill_ready',
      category: 'utility',
      language: 'en',
    });
    expect(msg.sms).toBe(
      'Ali   Motors\nGulberg: bill for Toyota Corolla (LEA1234), total Rs. 8,500. View it: https://carfax.pk/b/tok',
    );
    expect(templateParam('  ')).toBe('—');
    expect(templateParam('x'.repeat(200))).toHaveLength(120);
  });

  it('counts SMS parts: 160 GSM characters, 70 for Urdu', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('[]'.repeat(40))).toBe(1); // 80 characters that count double
    const urdu = loginCodeMessage(phone, '042917', 'ur').sms!;
    expect(urdu).toContain('042917');
    expect(smsSegments(urdu)).toBe(Math.ceil(urdu.length / 67));
  });
});

describe('the delivery webhook', () => {
  it('checks the signature of the raw body', () => {
    const body = Buffer.from('{"entry":[]}');
    const signature = `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
    expect(verifyWebhookSignature(body, signature, 'app-secret')).toBe(true);
    expect(verifyWebhookSignature(Buffer.from('{"entry": []}'), signature, 'app-secret')).toBe(
      false,
    );
    expect(verifyWebhookSignature(body, signature, 'other-secret')).toBe(false);
    expect(verifyWebhookSignature(body, undefined, 'app-secret')).toBe(false);
    expect(verifyWebhookSignature(body, 'sha256=zz', 'app-secret')).toBe(false);
  });

  it('reads delivery statuses and skips everything else', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA',
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  {
                    id: 'wamid.1',
                    status: 'delivered',
                    timestamp: '1764300000',
                    recipient_id: '923001234567',
                  },
                  {
                    id: 'wamid.2',
                    status: 'failed',
                    timestamp: '1764300005',
                    errors: [{ code: 131026, title: 'x' }],
                  },
                  { id: 'wamid.3', status: 'played', timestamp: '1764300009' },
                  { id: 'wamid.4', status: 'deleted', timestamp: '1764300009' },
                  { status: 'sent' },
                ],
              },
            },
            {
              field: 'messages',
              value: { messages: [{ from: '923001234567', text: { body: 'hi' } }] },
            },
          ],
        },
      ],
    };
    expect(parseStatusUpdates(payload)).toEqual([
      {
        providerMessageId: 'wamid.1',
        status: 'delivered',
        at: new Date(1764300000_000),
        errorCode: null,
      },
      {
        providerMessageId: 'wamid.2',
        status: 'failed',
        at: new Date(1764300005_000),
        errorCode: 131026,
      },
      {
        providerMessageId: 'wamid.3',
        status: 'read',
        at: new Date(1764300009_000),
        errorCode: null,
      },
    ]);
    expect(parseStatusUpdates({ hello: 'world' })).toEqual([]);
    expect(parseStatusUpdates(null)).toEqual([]);
  });
});

describe('service reminders (workers/05)', () => {
  it('a reminder template, and an SMS that says how to stop them', () => {
    const msg = reminderMessage(
      phone,
      {
        garage: 'Ali Motors',
        car: 'Honda City',
        plate: 'LEA1234',
        work: 'oil change',
        date: '2027-02-18',
      },
      'en',
    );
    expect(msg.whatsapp).toMatchObject({ name: 'carfax_service_reminder', language: 'en' });
    expect(
      (msg.whatsapp!.components[0] as { parameters: { text: string }[] }).parameters.map(
        (p) => p.text,
      ),
    ).toEqual(['Honda City', 'LEA1234', 'oil change', '2027-02-18', 'Ali Motors']);
    expect(msg.sms).toMatch(/^Ali Motors: your Honda City \(LEA1234\) is due.*Reply STOP/);
  });

  it("reads customers' text and button replies from a webhook, skipping everything else", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: '923001234567', type: 'text', text: { body: 'STOP' } },
                  { from: '923001234568', type: 'button', button: { text: 'Stop reminders' } },
                  { from: '923001234569', type: 'image', image: { id: 'x' } },
                  { from: 'not-a-number', type: 'text', text: { body: 'STOP' } },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(parseIncomingReplies(payload)).toEqual([
      { from: '+923001234567', text: 'STOP' },
      { from: '+923001234568', text: 'Stop reminders' },
    ]);
    expect(parseIncomingReplies({ nonsense: true })).toEqual([]);
  });
});
