import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Fast alone, but the first i18n/Intl load can be slow while CI runs every package at once.
    testTimeout: 20_000,
  },
});
