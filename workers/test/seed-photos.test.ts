import { randomUUID } from 'node:crypto';
import { schema } from '@carfax/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { samplePhoto, seedPhotos } from '../src/seed/photos';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

describe('seed photos (admin/10)', () => {
  it('draws real JPEGs', async () => {
    for (const kind of ['odometer', 'before', 'after'] as const) {
      const meta = await sharp(await samplePhoto(kind, 84_250)).metadata();
      expect(meta).toMatchObject({ format: 'jpeg', width: 1200, height: 900 });
    }
  });

  it('gives seeded rows a file and its processed versions; a second run does nothing', async () => {
    const jobId = await w.job(await w.car(), '2026-11-20', 84_250, { photo: 'none' });
    const prefix = `seed/test-${randomUUID()}/`;
    const ids = [randomUUID(), randomUUID()];
    await w.owner.insert(schema.jobPhotos).values(
      ids.map((id, i) => ({
        id,
        jobId,
        kind: i === 0 ? ('odometer' as const) : ('before' as const),
        storageKey: `${prefix}${id}.jpg`,
        uploadedAt: new Date(),
        takenAt: new Date(),
        ocrReading: i === 0 ? 84_250 : null,
      })),
    );

    expect(await seedPhotos(w.deps.db, w.storage, { prefix })).toEqual({ uploaded: 2 });
    for (const id of ids) {
      const [row] = await w.owner
        .select()
        .from(schema.jobPhotos)
        .where(eq(schema.jobPhotos.id, id));
      expect(row!.processedAt).toBeInstanceOf(Date);
      expect(row!.invalidReason).toBeNull();
      const display = await w.storage.get(row!.displayKey!);
      expect((await sharp(display).metadata()).format).toBe('jpeg');
    }
    expect(await seedPhotos(w.deps.db, w.storage, { prefix })).toEqual({ uploaded: 0 });
  });
});
