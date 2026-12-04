import { QUEUES } from '@carfax/queue';
import { buildOrderReport, ordersToBuild } from '../reports/build';
import { ordersWithoutPdf } from '../reports/deliver';
import type { Handler } from '../processors';

/** One order's report (workers/06): queued by the API when an order is paid, or free. */
export const buildReportHandler: Handler<{ orderId: string }> = async ({ orderId }, ctx) => {
  const result = await buildOrderReport(ctx.db, orderId);
  // Then its PDF (workers/07), on its own queue.
  if (result.status === 'built')
    await ctx.queues.enqueue(QUEUES.pdfs, 'render-report', { orderId }, { jobId: orderId });
  if (result.status === 'skipped' && result.reason !== 'already_built')
    ctx.logger.warn({ orderId, reason: result.reason }, 'report not built');
  return result;
};

/**
 * Every minute: builds orders ready for 30 seconds without a report, and makes the PDFs of
 * orders built 2 minutes ago without one (workers/07).
 */
export const reportSweepHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const ids = await ordersToBuild(ctx.db);
  if (ids.length)
    await ctx.queues.enqueueMany(
      QUEUES.reports,
      'build',
      ids.map((orderId) => ({ data: { orderId }, jobId: `${orderId}-sweep` })),
    );
  const noPdf = await ordersWithoutPdf(ctx.db);
  if (noPdf.length)
    await ctx.queues.enqueueMany(
      QUEUES.pdfs,
      'render-report',
      noPdf.map((orderId) => ({ data: { orderId }, jobId: `${orderId}-sweep` })),
    );
  return { queued: ids.length, pdfsQueued: noPdf.length };
};
