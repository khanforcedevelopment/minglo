import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Integration tests against real PostgreSQL + Redis (see test/*.integration.test.ts). */
export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
