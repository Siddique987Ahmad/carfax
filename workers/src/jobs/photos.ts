import { QUEUES } from '@carfax/queue';
import { photosToSweep, processPhoto } from '../photos/process';
import type { Handler } from '../processors';

/**
 * One uploaded photo (workers/03): queued by the API's sync push once the file is in storage.
 * Afterwards the job's flag checks run again, since the photo may now be invalid or its EXIF may
 * disagree with the app's capture data.
 */
export const processPhotoHandler: Handler<{ photoId: string }> = async ({ photoId }, ctx) => {
  const outcome = await processPhoto(ctx.db, ctx.storage, photoId);
  if (outcome.status !== 'skipped') {
    await ctx.queues.enqueue(
      QUEUES.flagChecks,
      'check-job',
      { jobId: outcome.jobId },
      { jobId: `${outcome.jobId}-processed-${photoId}` },
    );
  }
  if (outcome.status === 'invalid')
    ctx.logger.warn({ photoId, reason: outcome.reason }, 'invalid photo file');
  return outcome;
};

/** Every minute: queues uploaded photos whose processing was never queued. */
export const photoSweepHandler: Handler<Record<string, never>> = async (_data, ctx) => {
  const ids = await photosToSweep(ctx.db);
  if (ids.length) {
    ctx.logger.warn(`photo sweeper found ${ids.length} unprocessed photo(s)`);
    await ctx.queues.enqueueMany(
      QUEUES.photos,
      'process-photo',
      ids.map((photoId) => ({ data: { photoId }, jobId: `${photoId}-sweep` })),
    );
  }
  return { queued: ids.length };
};
