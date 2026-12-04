import { QUEUES } from '@carfax/queue';
import { messagesToSweep, sendQueuedMessage } from '../messages/send';
import type { Handler } from '../processors';

/** One queued message (workers/04): a bill, or a service reminder (workers/05). */
export const sendMessageHandler: Handler<{ messageId: string }> = async ({ messageId }, ctx) => {
  const lastTry = ctx.job.attemptsMade + 1 >= (ctx.job.opts.attempts ?? 1);
  const result = await sendQueuedMessage(ctx.db, ctx.messenger, messageId, {
    publicWebUrl: ctx.publicWebUrl,
    lastTry,
  });
  if (result.status === 'failed')
    ctx.logger.warn({ messageId, errorCode: result.errorCode }, 'message not sent');
  return result;
};

/** Every minute: queues messages whose queue entry was lost. */
export const messageSweepHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const ids = await messagesToSweep(ctx.db);
  if (ids.length) {
    ctx.logger.warn(`message sweeper found ${ids.length} unsent message(s)`);
    await ctx.queues.enqueueMany(
      QUEUES.messages,
      'send',
      ids.map((messageId) => ({ data: { messageId }, jobId: `${messageId}-sweep` })),
    );
  }
  return { queued: ids.length };
};
