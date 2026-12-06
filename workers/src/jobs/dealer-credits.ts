import { addMonthlyDealerCredits } from '../dealer-credits';
import type { Handler } from '../processors';

/** Daily (admin/18): dealers' monthly plan credits, once a month each. */
export const dealerCreditsHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const result = await addMonthlyDealerCredits(ctx.db);
  ctx.logger.info(result, 'dealer credits');
  return result;
};
