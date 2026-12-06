import { writeMetricsForDays } from '../daily-metrics';
import type { Handler } from '../processors';

/**
 * Nightly (admin/16): yesterday's metrics, and the day before again, so late syncs and reminder
 * outcomes set overnight are counted.
 */
export const dailyMetricsHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const result = await writeMetricsForDays(ctx.db, 2);
  ctx.logger.info(result, 'daily metrics written');
  return result;
};
