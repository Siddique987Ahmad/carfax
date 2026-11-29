import { QUEUES } from '@carfax/queue';
import { carJobIds, type CheckOutcome, checkAndRecord, jobsToSweep } from '../flags/run';
import type { Handler, WorkerDeps } from '../processors';

/** Queue id of the re-check when a job's photo grace period ends. */
export const graceRecheckId = (jobId: string) => `${jobId}-photo-grace`;

async function checkOne(jobId: string, ctx: WorkerDeps): Promise<CheckOutcome> {
  const outcome = await checkAndRecord(ctx.db, jobId);
  if (outcome.status === 'waiting') {
    // Decide again when the grace period ends (the photo may arrive first: its own check runs then).
    await ctx.queues.enqueue(
      QUEUES.flagChecks,
      'check-job',
      { jobId },
      {
        jobId: graceRecheckId(jobId),
        delay: Math.max(0, outcome.recheckAt.getTime() - Date.now()) + 60_000,
      },
    );
  }
  ctx.logger.debug({ jobId, outcome }, 'flag check');
  return outcome;
}

/** One job: after a sync push, a photo upload, or the grace period ending. */
export const checkJobHandler: Handler<{ jobId: string }> = ({ jobId }, ctx) => checkOne(jobId, ctx);

/** Every job of a car: after ops edits a job or the car, or merges two cars (admin/12, admin/13). */
export const checkCarHandler: Handler<{ carId: string }> = async ({ carId }, ctx) => {
  const counts: Record<string, number> = {};
  for (const jobId of await carJobIds(ctx.db, carId)) {
    const { status } = await checkOne(jobId, ctx);
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
};

/** Finds jobs whose check was never queued and queues them (runs every minute). */
export const sweepHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const ids = await jobsToSweep(ctx.db);
  if (ids.length) {
    ctx.logger.warn(`flag-check sweeper found ${ids.length} unchecked job(s)`);
    await ctx.queues.enqueueMany(
      QUEUES.flagChecks,
      'check-job',
      ids.map((jobId) => ({ data: { jobId }, jobId: `${jobId}-sweep` })),
    );
  }
  return { queued: ids.length };
};
