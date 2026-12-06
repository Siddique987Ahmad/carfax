import { schema } from '@carfax/db';
import { QUEUES } from '@carfax/queue';
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderReportHandler } from '../src/jobs/pdfs';
import { buildOrderReport } from '../src/reports/build';
import { makeOrderPdf, ordersWithoutPdf } from '../src/reports/deliver';
import { type PdfRenderer, PdfRenderer as PdfRendererClass } from '../src/reports/pdf';
import { startWorkerTest, until, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

/** A car with two approved records, and a free order for it. */
async function order(
  opts: {
    buyerPhone?: string | null;
    locale?: 'en' | 'ur';
    pricePkr?: number;
    status?: 'paid';
  } = {},
) {
  const carId = await w.car();
  for (const [date, km] of [
    ['2025-01-10', 40_000],
    ['2025-07-02', 48_500],
  ] as const) {
    const jobId = await w.job(carId, date, km, { status: 'approved', photo: 'none' });
    await w.owner.insert(schema.jobItems).values({ jobId, workType: 'oil_change' });
  }
  const [row] = await w.owner
    .insert(schema.reportOrders)
    .values({
      carId,
      buyerPhone: opts.buyerPhone === undefined ? '+923451234567' : opts.buyerPhone,
      locale: opts.locale ?? 'en',
      pricePkr: opts.pricePkr ?? 0,
      status: opts.status ?? 'pending',
    })
    .returning();
  return row!;
}
const orderRow = async (id: string) =>
  (await w.owner.select().from(schema.reportOrders).where(eq(schema.reportOrders.id, id)))[0]!;

describe('a report PDF', () => {
  it('a free order is built, printed, stored privately, delivered, and the buyer gets the link on WhatsApp', async () => {
    const o = await order({ locale: 'ur' });
    const print = vi.spyOn(PdfRendererClass.prototype, 'render');
    const started = Date.now();
    await w.queues.enqueue(QUEUES.reports, 'build', { orderId: o.id }, { jobId: o.id });
    const done = await until(async () => {
      const row = await orderRow(o.id);
      return row.pdfKey ? row : undefined;
    }, 30_000);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(done).toMatchObject({ status: 'delivered', pdfError: null });
    expect(done.verifyCode).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(done.pdfKey).toBe(`${o.id}/${done.verifyCode}.pdf`);
    // Every page carries the verification code and page number (web/10).
    const footer = print.mock.calls.at(-1)![1]!.footer!;
    expect(footer).toContain(done.verifyCode!);
    expect(footer).toContain('class="pageNumber"');
    expect(footer).toContain('dir="rtl"');
    print.mockRestore();

    const pdf = await w.reports.get(done.pdfKey!);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(5_000);

    const [message] = await until(async () => {
      const sent = w.memory.whatsapp.to('+923451234567');
      return sent.length ? sent : undefined;
    });
    expect(message!.whatsapp).toMatchObject({ name: 'carfax_report_ready', language: 'ur' });
    const params = (
      message!.whatsapp!.components[0] as { parameters: { text: string }[] }
    ).parameters.map((p) => p.text);
    expect(params).toEqual([
      'Toyota Corolla',
      expect.stringMatching(/^FLG\d{4}$/),
      `https://carfax.test/reports/${o.id}`,
    ]);
  });

  it('without a phone it is delivered with no message; a second run changes nothing', async () => {
    const o = await order({ buyerPhone: null });
    await buildOrderReport(w.deps.db, o.id);
    const first = await makeOrderPdf(w.deps, o.id);
    expect(first).toMatchObject({ status: 'delivered', messageId: null });
    expect(await makeOrderPdf(w.deps, o.id)).toEqual({ status: 'skipped', reason: 'already_done' });
    expect((await orderRow(o.id)).status).toBe('delivered');
  });

  it('an order whose report is not built yet is skipped', async () => {
    const o = await order();
    expect(await makeOrderPdf(w.deps, o.id)).toEqual({ status: 'skipped', reason: 'not_built' });
  });

  it('the sweeper finds built orders still without a PDF after 2 minutes', async () => {
    const o = await order();
    await buildOrderReport(w.deps.db, o.id, new Date(Date.now() - 3 * 60_000));
    expect(await ordersWithoutPdf(w.deps.db)).toContain(o.id);
  });
});

describe('when Chrome fails', () => {
  const broken = {
    render: () => Promise.reject(new Error('Chrome crashed')),
  } as unknown as PdfRenderer;
  const run = (orderId: string, attemptsMade: number) =>
    renderReportHandler(
      { orderId },
      {
        ...w.deps,
        pdf: broken,
        job: { attemptsMade, opts: { attempts: 5 } } as unknown as Job,
      },
    );

  it('it is retried, and after the last try a paid order is marked for ops and a refund', async () => {
    const o = await order({ pricePkr: 500, status: 'paid' });
    await buildOrderReport(w.deps.db, o.id);
    await expect(run(o.id, 0)).rejects.toThrow('Chrome crashed');
    expect((await orderRow(o.id)).pdfError).toBeNull();

    expect(await run(o.id, 4)).toEqual({ status: 'failed' });
    expect(await orderRow(o.id)).toMatchObject({
      status: 'paid',
      pdfKey: null,
      pdfError: 'error_chrome_crashed',
    });
    const [entry] = await w.owner
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entity, 'report_order'), eq(schema.auditLogs.entityId, o.id)));
    expect(entry).toMatchObject({ action: 'report.pdf_failed', actorId: null });
    expect(entry!.note).toMatch(/refund them/);
    // Given up: the sweeper leaves it for ops.
    expect(await ordersWithoutPdf(w.deps.db)).not.toContain(o.id);
  });
});
