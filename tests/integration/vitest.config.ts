import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Tests share one database; run files sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
