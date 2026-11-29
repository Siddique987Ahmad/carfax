import { type Db, schema, withSystem } from '@carfax/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import sharp, { type Metadata } from 'sharp';
import type { PhotoStorage } from '../storage';
import { readExifCapture } from './exif';

const { jobPhotos } = schema;

/** The two smaller versions (workers/03): long side at most this many pixels. */
export const PHOTO_VERSIONS = { thumb: 300, display: 1280 } as const;

/** Where a version is stored, next to the original: `…/<photoId>.jpg` → `…/<photoId>.thumb.jpg`. */
export const versionKey = (storageKey: string, version: keyof typeof PHOTO_VERSIONS) =>
  storageKey.replace(/\.jpg$/, '') + `.${version}.jpg`;

export type ProcessOutcome =
  | { status: 'processed'; jobId: string; thumbKey: string; displayKey: string }
  | { status: 'invalid'; jobId: string; reason: 'not_jpeg' | 'unreadable' }
  | { status: 'skipped'; reason: 'not_found' | 'not_uploaded' | 'already_processed' };

/** A smaller copy: turned upright, resized, re-encoded. sharp writes no EXIF unless asked to. */
function version(original: Buffer, size: number) {
  return sharp(original)
    .autoOrient()
    .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}

/**
 * Processes one uploaded photo (workers/03): checks the bytes really are a JPEG, saves a thumbnail
 * and a display version without EXIF next to the original (which stays untouched as evidence), and
 * records the EXIF time and GPS for the flag checks to compare. Safe to run twice: versions are
 * rewritten to the same keys and the row is only updated once.
 * Storage errors are thrown, so the queue retries; a file sharp can't read is a result, not an error.
 */
export async function processPhoto(
  db: Db,
  storage: PhotoStorage,
  photoId: string,
): Promise<ProcessOutcome> {
  const [photo] = await withSystem(db, (tx) =>
    tx
      .select({
        jobId: jobPhotos.jobId,
        storageKey: jobPhotos.storageKey,
        uploadedAt: jobPhotos.uploadedAt,
        processedAt: jobPhotos.processedAt,
      })
      .from(jobPhotos)
      .where(eq(jobPhotos.id, photoId)),
  );
  if (!photo) return { status: 'skipped', reason: 'not_found' };
  if (photo.processedAt) return { status: 'skipped', reason: 'already_processed' };
  if (!photo.uploadedAt || !photo.storageKey) return { status: 'skipped', reason: 'not_uploaded' };

  const original = await storage.get(photo.storageKey);
  const save = (values: Partial<typeof jobPhotos.$inferInsert>) =>
    withSystem(db, (tx) =>
      tx
        .update(jobPhotos)
        .set({ processedAt: sql`now()`, ...values })
        .where(and(eq(jobPhotos.id, photoId), isNull(jobPhotos.processedAt))),
    );

  let metadata: Metadata;
  try {
    metadata = await sharp(original).metadata();
  } catch {
    await save({ invalidReason: 'unreadable' });
    return { status: 'invalid', jobId: photo.jobId, reason: 'unreadable' };
  }
  if (metadata.format !== 'jpeg') {
    await save({ invalidReason: 'not_jpeg' });
    return { status: 'invalid', jobId: photo.jobId, reason: 'not_jpeg' };
  }

  let thumb: Buffer;
  let display: Buffer;
  try {
    [thumb, display] = await Promise.all([
      version(original, PHOTO_VERSIONS.thumb),
      version(original, PHOTO_VERSIONS.display),
    ]);
  } catch {
    // A JPEG header with broken image data.
    await save({ invalidReason: 'unreadable' });
    return { status: 'invalid', jobId: photo.jobId, reason: 'unreadable' };
  }
  const thumbKey = versionKey(photo.storageKey, 'thumb');
  const displayKey = versionKey(photo.storageKey, 'display');
  await storage.put(thumbKey, thumb);
  await storage.put(displayKey, display);

  const exif = readExifCapture(metadata.exif);
  await save({
    thumbKey,
    displayKey,
    exifTakenAt: exif.takenAt,
    exifLat: exif.lat,
    exifLng: exif.lng,
  });
  return { status: 'processed', jobId: photo.jobId, thumbKey, displayKey };
}

/** Uploaded photos not processed after 5 minutes (their queue entry was lost), oldest first. */
export async function photosToSweep(db: Db, limit = 200): Promise<string[]> {
  return withSystem(db, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from job_photos
      where uploaded_at is not null and processed_at is null
        and uploaded_at < now() - interval '5 minutes'
      order by uploaded_at
      limit ${limit}::int`);
    return rows.rows.map((r) => r.id);
  });
}
