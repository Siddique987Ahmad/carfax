import { QUEUES } from '@carfax/queue';
import { makeOrderPdf, recordPdfFailure } from '../reports/deliver';
import type { Handler } from '../processors';

/**
 * One order's PDF (workers/07), queued when its report is built. A failure is retried with the
 * queue's backoff; after the last try the order is marked for ops (and a refund, if paid).
 */
export const renderReportHandler: Handler<{ orderId: string }> = async ({ orderId }, ctx) => {
  try {
    const result = await makeOrderPdf(ctx, orderId);
    if (result.status === 'delivered' && result.messageId)
      await ctx.queues.enqueue(
        QUEUES.messages,
        'send',
        { messageId: result.messageId },
        { jobId: result.messageId },
      );
    return result;
  } catch (error) {
    const lastTry = ctx.job.attemptsMade + 1 >= (ctx.job.opts.attempts ?? 1);
    if (!lastTry) throw error;
    const reason =
      error instanceof Error ? error.name + ' ' + error.message.slice(0, 40) : 'unknown';
    await recordPdfFailure(ctx.db, orderId, reason);
    ctx.logger.error({ orderId }, `report PDF failed for good: ${String(error)}`);
    return { status: 'failed' as const };
  }
};
