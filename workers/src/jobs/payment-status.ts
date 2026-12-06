import { checkStuckPayments } from '../payment-status';
import type { Handler } from '../processors';

/** Every 5 minutes (api/18): payments whose callback never came. */
export const paymentStatusHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const result = await checkStuckPayments(ctx);
  if (result.checked || result.ordersCancelled) ctx.logger.info(result, 'payment status check');
  return result;
};
