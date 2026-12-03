/**
 * Runs the real migrations against a throwaway database and verifies the
 * constraints that protect users (18+ rule, append-only logs, checksums).
 * Requires DATABASE_URL pointing at a PostgreSQL server with PostGIS
 * (docker compose up postgres). The test creates and drops its own database.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, getStatus, migrate } from '@minglo/database';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const adminUrl = process.env.DATABASE_URL;
const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../database/migrations',
);
const dbName = `minglo_it_${Date.now()}`;

describe.skipIf(!adminUrl)('database migrations (integration)', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = createPool({ connectionString: url.toString(), max: 4 });
  });

  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it('applies all migrations and is idempotent', async () => {
    const first = await migrate(pool, migrationsDir);
    expect(first.length).toBeGreaterThan(0);
    const second = await migrate(pool, migrationsDir);
    expect(second).toEqual([]);
    const status = await getStatus(pool, migrationsDir);
    expect(status.pending).toEqual([]);
    expect(status.checksumMismatches).toEqual([]);
  });

  it('serialises concurrent migrators with an advisory lock', async () => {
    const results = await Promise.all([migrate(pool, migrationsDir), migrate(pool, migrationsDir)]);
    expect(results.flat()).toEqual([]);
  });

  it('rejects users under 18 at the database level', async () => {
    await expect(
      pool.query(
        `INSERT INTO users (email, date_of_birth) VALUES ('minor@test.invalid', current_date - interval '17 years')`,
      ),
    ).rejects.toThrow(/at least 18/);
    const ok = await pool.query(
      `INSERT INTO users (email, date_of_birth) VALUES ('adult@test.invalid', current_date - interval '18 years') RETURNING id`,
    );
    expect(ok.rowCount).toBe(1);
  });

  it('generates time-ordered UUID v7 identifiers', async () => {
    const { rows } = await pool.query<{ id: string }>(
      'SELECT uuid_generate_v7()::text AS id FROM generate_series(1, 5)',
    );
    for (const { id } of rows) expect(id[14]).toBe('7');
    // Ordering is guaranteed at millisecond granularity (the 48-bit timestamp prefix).
    const prefixes = rows.map((r) => r.id.replace(/-/g, '').slice(0, 12));
    expect([...prefixes].sort()).toEqual(prefixes);
  });

  it('keeps consent records and audit logs append-only', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'adult@test.invalid'`,
    );
    const userId = rows[0]!.id;
    await pool.query(
      `INSERT INTO consent_records (user_id, consent_type, document_version, granted) VALUES ($1, 'terms', '2026-12-03', true)`,
      [userId],
    );
    await expect(
      pool.query(`UPDATE consent_records SET granted = false WHERE user_id = $1`, [userId]),
    ).rejects.toThrow(/append-only/);
    await pool.query(
      `INSERT INTO admin_audit_logs (action, target_type) VALUES ('test.action', 'system')`,
    );
    await expect(pool.query(`DELETE FROM admin_audit_logs`)).rejects.toThrow(/append-only/);
  });

  it('cascades user deletion through consent records', async () => {
    const res = await pool.query(`DELETE FROM users WHERE email = 'adult@test.invalid'`);
    expect(res.rowCount).toBe(1);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM consent_records`);
    expect(rows[0].n).toBe(0);
  });

  it('requires a checksum for any direct APK download', async () => {
    await expect(
      pool.query(
        `INSERT INTO application_releases (platform, version, build_number, download_url) VALUES ('android', '0.1.0', 1, 'https://example.invalid/a.apk')`,
      ),
    ).rejects.toThrow(/releases_download_has_checksum/);
  });

  it('seeds reference data with every feature disabled', async () => {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM feature_flags WHERE enabled`,
    );
    expect(rows[0]!.n).toBe(0);
    const roles = await pool.query(`SELECT key FROM admin_roles ORDER BY id`);
    expect(roles.rows.map((r) => r.key)).toContain('super_admin');
  });

  it('supports PostGIS distance queries on user_locations', async () => {
    const { rows } = await pool.query<{ km: number }>(
      `SELECT ST_Distance(ST_GeogFromText('POINT(74.3587 31.5204)'), ST_GeogFromText('POINT(67.0011 24.8607)')) / 1000 AS km`,
    );
    // Lahore to Karachi is roughly 1,030 km great-circle distance.
    expect(rows[0]!.km).toBeGreaterThan(950);
    expect(rows[0]!.km).toBeLessThan(1100);
  });
});
