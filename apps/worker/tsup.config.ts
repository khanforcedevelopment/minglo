import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts', 'src/terminate-live.ts', 'src/adjust-coins.ts'],
  format: ['esm'],
  sourcemap: true,
  clean: true,
  target: 'node22',
  dts: false,
});
