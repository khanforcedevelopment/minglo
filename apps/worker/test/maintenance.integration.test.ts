/**
 * Runs the account-deletion and cleanup jobs against a throwaway PostgreSQL
 * database. Skipped without DATABASE_URL (see `pnpm test:integration`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Pool, createPool, migrate } from '@minglo/database';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanupAuthArtifacts, processDueDeletions } from '../src/maintenance';

const adminUrl = process.env.DATABASE_URL;
const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../database/migrations',
);
const dbName = `minglo_worker_it_${Date.now()}`;

describe.skipIf(!adminUrl)('maintenance jobs (integration)', () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = createPool({ connectionString: url.toString(), max: 2 });
    await migrate(pool, migrationsDir);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  async function createUser(email: string): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, email_normalized, date_of_birth, status) VALUES ($1, $1, '1990-01-01', 'active') RETURNING id`,
      [email],
    );
    const id = rows[0]!.id;
    await pool.query(
      `INSERT INTO consent_records (user_id, consent_type, document_version, granted) VALUES ($1, 'terms', 'v1', true)`,
      [id],
    );
    await pool.query(`INSERT INTO auth_events (user_id, event_type) VALUES ($1, 'register')`, [id]);
    return id;
  }

  it('hard-deletes accounts whose grace period ended and keeps proof of deletion', async () => {
    const due = await createUser('due@example.com');
    const notYet = await createUser('later@example.com');
    await pool.query(
      `INSERT INTO account_deletion_requests (user_id, source, status, scheduled_for)
       VALUES ($1, 'app', 'scheduled', now() - interval '1 minute'), ($2, 'app', 'scheduled', now() + interval '10 days')`,
      [due, notYet],
    );

    expect(await processDueDeletions(pool)).toBe(1);

    const users = await pool.query('SELECT id FROM users WHERE id = ANY($1::uuid[])', [
      [due, notYet],
    ]);
    expect(users.rows.map((r) => r.id)).toEqual([notYet]);
    const requests = await pool.query(
      `SELECT user_id, status, completed_at FROM account_deletion_requests WHERE status = 'completed'`,
    );
    expect(requests.rows).toHaveLength(1);
    expect(requests.rows[0].user_id).toBeNull();
    expect(requests.rows[0].completed_at).not.toBeNull();
    // Security log rows survive with the user reference removed.
    const events = await pool.query(
      `SELECT count(*)::int AS n FROM auth_events WHERE user_id IS NULL`,
    );
    expect(events.rows[0].n).toBeGreaterThanOrEqual(1);

    expect(await processDueDeletions(pool)).toBe(0);
  });

  it('removes expired OTP challenges', async () => {
    await pool.query(
      `INSERT INTO otp_challenges (purpose, channel, destination_hash, code_hash, expires_at, created_at)
       VALUES ('login', 'email', 'h1', 'c1', now() - interval '3 days', now() - interval '3 days'),
              ('login', 'email', 'h2', 'c2', now() + interval '5 minutes', now())`,
    );
    const result = await cleanupAuthArtifacts(pool);
    expect(result.otps).toBe(1);
  });
});
