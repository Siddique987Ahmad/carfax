// `pnpm db:seed:photos` (admin/10): sample images for the seeded photo rows, so the review screens
// have something to show. Run after `pnpm db:seed` (or db:seed:demo); needs the photo bucket.
import { createDb } from '@carfax/db';
import { loadConfig } from './config';
import { seedPhotos } from './seed/photos';
import { PhotoStorage } from './storage';

async function main() {
  const config = loadConfig();
  if (config.NODE_ENV === 'production') throw new Error('Seed photos are for development only');
  const { db, pool } = createDb(config.DATABASE_URL);
  try {
    const started = Date.now();
    const { uploaded } = await seedPhotos(db, new PhotoStorage(config), {
      onProgress: (done, total) => {
        if (done % 200 === 0 || done === total) console.log(`  ${done}/${total} photos`);
      },
    });
    console.log(
      `seed photos: ${uploaded} uploaded and processed in ${((Date.now() - started) / 1000).toFixed(1)}s`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
