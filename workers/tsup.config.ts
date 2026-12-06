import { defineConfig } from 'tsup';

/** Like the API (api/01): bundled to dist/main.js, with the @carfax/* TypeScript packages compiled in. */
export default defineConfig({
  entry: {
    main: 'src/main.ts',
    'seed-photos': 'src/seed-photos.ts',
    'metrics-backfill': 'src/metrics-backfill.ts',
  },
  format: 'cjs',
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  noExternal: [/^@carfax\//],
});
