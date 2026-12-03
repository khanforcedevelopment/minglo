/* eslint-disable no-console */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool } from './pool';
import { getStatus, migrate } from './migrator';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const migrationsDir = process.env.MIGRATIONS_DIR ?? path.join(repoRoot, 'database/migrations');
const devSeedsDir = path.join(repoRoot, 'database/seeds/dev');

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'status';
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const pool = createPool({
    connectionString: url,
    max: 2,
    applicationName: 'minglo-migrator',
    statementTimeoutMs: 0,
  });

  try {
    if (command === 'migrate') {
      const applied = await migrate(pool, migrationsDir, (m) => console.log(m));
      console.log(
        applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.',
      );
    } else if (command === 'status') {
      const s = await getStatus(pool, migrationsDir);
      console.log(`Applied: ${s.applied.length}`);
      for (const p of s.pending) console.log(`Pending: ${p.filename}`);
      for (const m of s.checksumMismatches) console.log(`MODIFIED AFTER APPLY: ${m}`);
      if (s.checksumMismatches.length) process.exitCode = 1;
    } else if (command === 'seed-dev') {
      const env = process.env.APP_ENV ?? 'development';
      if (env !== 'development' && env !== 'test') {
        throw new Error(`Refusing to load synthetic seed data when APP_ENV=${env}`);
      }
      const files = (await readdir(devSeedsDir)).filter((f) => f.endsWith('.sql')).sort();
      for (const f of files) {
        console.log(`Seeding ${f} (synthetic development data)`);
        await pool.query(await readFile(path.join(devSeedsDir, f), 'utf8'));
      }
    } else {
      throw new Error(`Unknown command: ${command}. Use migrate | status | seed-dev`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
