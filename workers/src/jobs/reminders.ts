import { QUEUES } from '@carfax/queue';
import { markNotReturned, queueDueReminders } from '../reminders/run';
import type { Handler } from '../processors';

/**
 * Every 15 minutes in the daytime (workers/05): auto reminders that are due go to the messages
 * queue. The time window is checked here too, so a late or manual run never sends at night.
 */
export const sendDueRemindersHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const { messageIds, outsideHours } = await queueDueReminders(ctx.db);
  if (messageIds.length)
    await ctx.queues.enqueueMany(
      QUEUES.messages,
      'send',
      messageIds.map((messageId) => ({ data: { messageId }, jobId: messageId })),
    );
  return { queued: messageIds.length, outsideHours };
};

/** Daily: sent reminders whose return window has passed without a visit are `not_returned`. */
export const reminderReturnsHandler: Handler<Record<string, never>> = async (_data, ctx) => ({
  notReturned: await markNotReturned(ctx.db),
});
