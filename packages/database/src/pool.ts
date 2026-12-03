import pg from 'pg';

export interface PoolOptions {
  connectionString: string;
  max?: number;
  applicationName?: string;
  /** Statement timeout protects the database from runaway queries. */
  statementTimeoutMs?: number;
  idleTimeoutMs?: number;
  connectionTimeoutMs?: number;
}

/**
 * Creates a bounded connection pool. In production, point DATABASE_URL at a
 * pooler (Supabase Supavisor / PgBouncer in transaction mode) and keep `max` small
 * per instance: total connections = instances × max.
 */
export function createPool(opts: PoolOptions): pg.Pool {
  return new pg.Pool({
    connectionString: opts.connectionString,
    max: opts.max ?? 10,
    application_name: opts.applicationName ?? 'minglo',
    statement_timeout: opts.statementTimeoutMs ?? 10_000,
    idleTimeoutMillis: opts.idleTimeoutMs ?? 30_000,
    connectionTimeoutMillis: opts.connectionTimeoutMs ?? 5_000,
  });
}

/** Runs `fn` inside a transaction, rolling back on error. */
export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDatabase(pool: pg.Pool): Promise<number> {
  const started = Date.now();
  await pool.query('SELECT 1');
  return Date.now() - started;
}

export type { Pool, PoolClient } from 'pg';
