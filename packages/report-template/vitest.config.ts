import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // React and Tailwind load slowly while CI runs every package at once.
    testTimeout: 20_000,
  },
});
