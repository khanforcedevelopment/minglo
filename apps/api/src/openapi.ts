/* Generates docs/openapi.json without starting the HTTP server or touching real data stores. */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createApp, buildOpenApiDocument } from './bootstrap';

async function run(): Promise<void> {
  const app = await createApp();
  await app.init();
  const doc = buildOpenApiDocument(app);
  const out = path.resolve(__dirname, '../../../docs/openapi.json');
  writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
  console.warn(`OpenAPI written to ${out}`);
  await app.close();
  // Open keep-alive handles (Redis/pg) can outlive close in a one-shot script.
  process.exit(0);
}

run().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
