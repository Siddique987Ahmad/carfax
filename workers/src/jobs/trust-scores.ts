import type { Handler } from '../processors';
import { recalculateTrustScores } from '../trust-score';

/** Nightly (admin/15): garage trust scores from the last 30 days. */
export const trustScoresHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const result = await recalculateTrustScores(ctx.db);
  ctx.logger.info(result, 'trust scores recalculated');
  return result;
};
