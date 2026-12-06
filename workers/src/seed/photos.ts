import { type Db, schema, withSystem } from '@carfax/db';
import { and, isNull, like, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { processPhoto } from '../photos/process';
import type { PhotoStorage } from '../storage';

/**
 * A stand-in photo for seeded rows (admin/10, from db/08): an odometer showing `reading`, or a
 * labelled before/after panel. Drawn as SVG and encoded by sharp as a real JPEG.
 */
export function samplePhoto(kind: 'odometer' | 'before' | 'after', reading: number | null) {
  const w = 1200;
  const h = 900;
  const digits = reading === null ? '------' : String(reading).padStart(6, '0');
  const body =
    kind === 'odometer'
      ? `<rect width="${w}" height="${h}" fill="#1f2937"/>
         <circle cx="${w / 2}" cy="${h / 2}" r="380" fill="#111827" stroke="#9ca3af" stroke-width="14"/>
         <rect x="290" y="390" width="620" height="140" rx="12" fill="#030712" stroke="#4b5563" stroke-width="6"/>
         <text x="${w / 2}" y="495" font-family="monospace" font-size="110" font-weight="bold"
               fill="#f9fafb" text-anchor="middle" letter-spacing="12">${digits}</text>
         <text x="${w / 2}" y="600" font-family="sans-serif" font-size="44" fill="#9ca3af" text-anchor="middle">km</text>
         <text x="${w / 2}" y="300" font-family="sans-serif" font-size="36" fill="#6b7280" text-anchor="middle">SAMPLE · seed data</text>`
      : `<rect width="${w}" height="${h}" fill="${kind === 'before' ? '#7f1d1d' : '#14532d'}"/>
         <rect x="200" y="250" width="800" height="400" rx="60" fill="#d1d5db" opacity="0.85"/>
         <text x="${w / 2}" y="480" font-family="sans-serif" font-size="120" font-weight="bold"
               fill="#111827" text-anchor="middle">${kind === 'before' ? 'BEFORE' : 'AFTER'}</text>
         <text x="${w / 2}" y="760" font-family="sans-serif" font-size="36" fill="#e5e7eb" text-anchor="middle">SAMPLE · seed data</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}

/**
 * `pnpm db:seed:photos`: gives every seeded photo row (storage keys under `seed/`) a file, then
 * runs the real photo step (workers/03) so the thumbnail and display versions exist. Rows already
 * processed are skipped, so it can run again after a re-seed.
 */
export async function seedPhotos(
  db: Db,
  storage: PhotoStorage,
  opts: {
    concurrency?: number;
    prefix?: string;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<{ uploaded: number }> {
  const rows = await withSystem(db, (tx) =>
    tx
      .select({
        id: schema.jobPhotos.id,
        kind: schema.jobPhotos.kind,
        storageKey: schema.jobPhotos.storageKey,
        ocrReading: schema.jobPhotos.ocrReading,
        odometerKm: schema.jobs.odometerKm,
      })
      .from(schema.jobPhotos)
      .innerJoin(schema.jobs, sql`${schema.jobs.id} = ${schema.jobPhotos.jobId}`)
      .where(
        and(
          like(schema.jobPhotos.storageKey, `${opts.prefix ?? 'seed/'}%`),
          isNull(schema.jobPhotos.processedAt),
        ),
      ),
  );
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      // The photo shows what the camera read; for a seeded OCR mismatch that differs from the typed km.
      const image = await samplePhoto(row.kind, row.ocrReading ?? row.odometerKm);
      await storage.put(row.storageKey!, image);
      await processPhoto(db, storage, row.id);
      opts.onProgress?.(++done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 8 }, work));
  return { uploaded: rows.length };
}
