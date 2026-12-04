import { runCleanup } from '../cleanup/run';
import type { Handler } from '../processors';

/**
 * Nightly (workers/08): removes data past its retention period (RETENTION_DAYS in @carfax/shared),
 * or only counts it while CLEANUP_ENABLED is off. Logs counts, never what was removed.
 */
export const cleanupHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const report = await runCleanup(ctx, { dryRun: !ctx.cleanupEnabled });
  ctx.logger.info(
    { dryRun: report.dryRun, ...report.counts },
    report.dryRun ? 'clean-up dry run: would delete' : 'clean-up deleted',
  );
  if (report.failed.length) throw new Error(`clean-up rules failed: ${report.failed.join('; ')}`);
  return report;
};
