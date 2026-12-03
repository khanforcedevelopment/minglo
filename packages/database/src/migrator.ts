import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';

/** Migration file names: `<14-digit timestamp>_<snake_case_name>.sql` (Supabase-compatible). */
export const MIGRATION_FILE_PATTERN = /^(\d{14})_([a-z0-9_]+)\.sql$/;

/** Arbitrary constant used for pg_advisory_lock so only one migrator runs at a time. */
const MIGRATION_LOCK_ID = 727_465_100;

export interface MigrationFile {
  version: string;
  name: string;
  filename: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigration {
  version: string;
  name: string;
  checksum: string;
  applied_at: Date;
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  pending: MigrationFile[];
  checksumMismatches: string[];
}

export function checksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

export async function loadMigrations(dir: string): Promise<MigrationFile[]> {
  const entries = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const files: MigrationFile[] = [];
  const seen = new Set<string>();
  for (const filename of entries) {
    const match = MIGRATION_FILE_PATTERN.exec(filename);
    if (!match) throw new Error(`Invalid migration file name: ${filename}`);
    const [, version, name] = match as unknown as [string, string, string];
    if (seen.has(version)) throw new Error(`Duplicate migration version: ${version}`);
    seen.add(version);
    const sql = await readFile(path.join(dir, filename), 'utf8');
    files.push({ version, name, filename, sql, checksum: checksum(sql) });
  }
  return files;
}

async function ensureTable(client: pg.PoolClient | pg.Pool): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version     text PRIMARY KEY,
      name        text NOT NULL,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )`);
}

export async function getStatus(pool: pg.Pool, dir: string): Promise<MigrationStatus> {
  await ensureTable(pool);
  const files = await loadMigrations(dir);
  const { rows } = await pool.query<AppliedMigration>(
    'SELECT version, name, checksum, applied_at FROM public.schema_migrations ORDER BY version',
  );
  const applied = new Map(rows.map((r) => [r.version, r]));
  return {
    applied: rows,
    pending: files.filter((f) => !applied.has(f.version)),
    checksumMismatches: files
      .filter((f) => applied.has(f.version) && applied.get(f.version)!.checksum !== f.checksum)
      .map((f) => f.filename),
  };
}

/**
 * Applies pending migrations in order, each in its own transaction, under an
 * advisory lock. Refuses to run if an applied migration was edited.
 */
export async function migrate(
  pool: pg.Pool,
  dir: string,
  log: (msg: string) => void = () => undefined,
): Promise<string[]> {
  const client = await pool.connect();
  const appliedNow: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await ensureTable(client);
    const status = await getStatus(pool, dir);
    if (status.checksumMismatches.length > 0) {
      throw new Error(
        `Applied migrations were modified: ${status.checksumMismatches.join(', ')}. ` +
          'Create a new migration instead of editing an applied one.',
      );
    }
    for (const file of status.pending) {
      log(`Applying ${file.filename}`);
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query(
          'INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [file.version, file.name, file.checksum],
        );
        await client.query('COMMIT');
        appliedNow.push(file.filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file.filename} failed: ${(err as Error).message}`);
      }
    }
    return appliedNow;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    client.release();
  }
}
