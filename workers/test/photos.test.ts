import { randomUUID } from 'node:crypto';
import { schema, withSystem } from '@carfax/db';
import { QUEUES } from '@carfax/queue';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { photosToSweep, processPhoto, versionKey } from '../src/photos/process';
import { phoneJpeg, pngBytes } from './fixtures';
import { startWorkerTest, until, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

const photoRow = async (id: string) =>
  (await w.owner.select().from(schema.jobPhotos).where(eq(schema.jobPhotos.id, id)))[0]!;

/** A synced job with its odometer photo row (uploaded) and the given file in storage. */
async function jobWithPhoto(file: Buffer, takenAt = new Date()) {
  const jobId = await w.job(await w.car(), '2026-11-20', 50_000, { photo: 'none' });
  const photoId = await w.photo(jobId, 'unprocessed', { takenAt });
  const { storageKey } = await photoRow(photoId);
  await w.storage.put(storageKey!, file);
  return { jobId, photoId, storageKey: storageKey! };
}
const process = (photoId: string) =>
  w.queues.enqueue(QUEUES.photos, 'process-photo', { photoId }, { jobId: photoId }); // as the API does

describe('a phone photo', () => {
  it('gets a thumbnail and a display version without EXIF, turned upright; the original is untouched', async () => {
    const takenAt = new Date();
    const original = await phoneJpeg({ takenAt, lat: 31.561, lng: 74.338 });
    const { jobId, photoId, storageKey } = await jobWithPhoto(original, takenAt);
    const started = Date.now();
    await process(photoId);
    const row = await until(async () => {
      const r = await photoRow(photoId);
      return r.processedAt ? r : undefined;
    });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(row).toMatchObject({
      thumbKey: versionKey(storageKey, 'thumb'),
      displayKey: versionKey(storageKey, 'display'),
      invalidReason: null,
    });
    expect(row.thumbKey).toBe(storageKey.replace(/\.jpg$/, '.thumb.jpg'));

    // Landscape pixels with a "rotate 90°" tag come out portrait, sized to fit.
    for (const [key, w_, h_] of [
      [row.thumbKey!, 225, 300],
      [row.displayKey!, 960, 1280],
    ] as const) {
      const meta = await sharp(await w.storage.get(key)).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', w_, h_]);
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    }
    expect((await w.storage.get(storageKey)).equals(original)).toBe(true);

    // The EXIF time and place are kept for the comparison; they match, so the job is approved.
    expect(row.exifTakenAt!.getTime()).toBe(Math.floor(takenAt.getTime() / 1000) * 1000);
    expect(row.exifLat).toBeCloseTo(31.561, 4);
    await until(async () => (await w.statusOf(jobId)) === 'approved');
  });

  it('whose EXIF says it was taken days earlier is flagged for review', async () => {
    const takenAt = new Date();
    const old = await phoneJpeg({ takenAt: new Date(takenAt.getTime() - 3 * 86_400_000) });
    const { jobId, photoId } = await jobWithPhoto(old, takenAt);
    await process(photoId);
    await until(async () => (await w.statusOf(jobId)) === 'flagged');
    expect(await w.openFlags(jobId)).toEqual(['PHOTO_METADATA_MISMATCH']);
  });

  it('is processed once: a second run changes nothing', async () => {
    const { photoId } = await jobWithPhoto(await phoneJpeg());
    expect((await processPhoto(w.deps.db, w.storage, photoId)).status).toBe('processed');
    const first = await photoRow(photoId);
    expect(await processPhoto(w.deps.db, w.storage, photoId)).toEqual({
      status: 'skipped',
      reason: 'already_processed',
    });
    expect((await photoRow(photoId)).processedAt).toEqual(first.processedAt);
  });
});

describe('a file that is not a usable JPEG', () => {
  it('a PNG is marked invalid and the job is flagged NO_PHOTO at once', async () => {
    const { jobId, photoId } = await jobWithPhoto(await pngBytes());
    await process(photoId);
    await until(async () => (await w.statusOf(jobId)) === 'flagged');
    expect(await w.openFlags(jobId)).toEqual(['NO_PHOTO']);
    expect(await photoRow(photoId)).toMatchObject({
      invalidReason: 'not_jpeg',
      thumbKey: null,
      displayKey: null,
    });
  });

  it('random bytes, or a JPEG header with nothing after it, are unreadable', async () => {
    const garbage = await jobWithPhoto(Buffer.from('definitely not a photo'));
    expect(await processPhoto(w.deps.db, w.storage, garbage.photoId)).toMatchObject({
      status: 'invalid',
      reason: 'unreadable',
    });
    const truncated = await jobWithPhoto((await phoneJpeg()).subarray(0, 400));
    expect(await processPhoto(w.deps.db, w.storage, truncated.photoId)).toMatchObject({
      status: 'invalid',
      reason: 'unreadable',
    });
  });

  it('a photo row whose file never arrived, or an unknown id, is skipped', async () => {
    const jobId = await w.job(await w.car(), '2026-11-20', 1000, { photo: 'none' });
    const pending = await w.photo(jobId, 'pending');
    expect(await processPhoto(w.deps.db, w.storage, pending)).toEqual({
      status: 'skipped',
      reason: 'not_uploaded',
    });
    expect(await processPhoto(w.deps.db, w.storage, randomUUID())).toEqual({
      status: 'skipped',
      reason: 'not_found',
    });
  });
});

describe('the photo sweeper', () => {
  it('finds uploaded photos not processed after 5 minutes, and its run processes them', async () => {
    const missed = await jobWithPhoto(await phoneJpeg());
    const fresh = await jobWithPhoto(await phoneJpeg());
    await withSystem(w.owner, (tx) =>
      tx
        .update(schema.jobPhotos)
        .set({ uploadedAt: new Date(Date.now() - 10 * 60_000) })
        .where(eq(schema.jobPhotos.id, missed.photoId)),
    );
    const found = await photosToSweep(w.deps.db);
    expect(found).toContain(missed.photoId);
    expect(found).not.toContain(fresh.photoId);

    await w.queues.enqueue(QUEUES.photos, 'sweep', {}, { jobId: 'sweep-test' });
    await until(async () => (await photoRow(missed.photoId)).processedAt);
  });
});
