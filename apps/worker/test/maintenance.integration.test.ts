/**
 * Runs the account-deletion and cleanup jobs against a throwaway PostgreSQL
 * database. Skipped without DATABASE_URL (see `pnpm test:integration`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Pool, createPool, migrate } from '@minglo/database';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupAuthArtifacts,
  cleanupDiscoverArtifacts,
  cleanupMatchArtifacts,
  cleanupMedia,
  drainStorageDeletions,
  processDueDeletions,
} from '../src/maintenance';
import { approvePostMedia, fanOutPost, trimFeeds } from '../src/social';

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

    await pool.query(
      `INSERT INTO profile_photos (user_id, position, object_key, thumb_key, width, height, content_hash)
       VALUES ($1, 0, $2, $3, 100, 100, 'h')`,
      [due, `photos/${due}/a.jpg`, `photos/${due}/a_thumb.jpg`],
    );

    expect(await processDueDeletions(pool)).toBe(1);

    // The user's files are queued for removal from storage.
    const queued = await pool.query<{ object_key: string }>(
      'SELECT object_key FROM storage_deletions ORDER BY id',
    );
    expect(queued.rows.map((r) => r.object_key).sort()).toEqual([
      `photos/${due}/a.jpg`,
      `photos/${due}/a_thumb.jpg`,
    ]);
    const deleted: string[] = [];
    expect(
      await drainStorageDeletions(pool, { delete: async (keys) => void deleted.push(...keys) }),
    ).toBe(2);
    expect(deleted).toHaveLength(2);
    expect((await pool.query('SELECT 1 FROM storage_deletions')).rowCount).toBe(0);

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

  it('expires unused uploads and old selfies, and retries failed storage deletes', async () => {
    const user = await createUser('media@example.com');
    await pool.query(
      `INSERT INTO media_uploads (user_id, kind, content_type, byte_size, object_key, expires_at)
       VALUES ($1, 'photo', 'image/jpeg', 10, $2, now() - interval '1 hour'),
              ($1, 'photo', 'image/jpeg', 10, $3, now() + interval '1 hour')`,
      [user, `incoming/${user}/old.jpg`, `incoming/${user}/new.jpg`],
    );
    await pool.query(
      `INSERT INTO verification_requests (user_id, kind, status, evidence_key, decided_at)
       VALUES ($1, 'selfie', 'rejected', $2, now() - interval '31 days')`,
      [user, `verification/${user}/s.jpg`],
    );
    expect(await cleanupMedia(pool)).toEqual({ uploads: 1, evidence: 1 });
    const keys = await pool.query<{ object_key: string }>(
      'SELECT object_key FROM storage_deletions ORDER BY object_key',
    );
    expect(keys.rows.map((r) => r.object_key)).toEqual([
      `incoming/${user}/old.jpg`,
      `verification/${user}/s.jpg`,
    ]);
    const ev = await pool.query(
      'SELECT evidence_key, evidence_deleted_at FROM verification_requests WHERE user_id = $1',
      [user],
    );
    expect(ev.rows[0].evidence_key).toBeNull();
    expect(ev.rows[0].evidence_deleted_at).not.toBeNull();

    const failing = { delete: async () => Promise.reject(new Error('storage down')) };
    expect(await drainStorageDeletions(pool, failing)).toBe(0);
    const attempts = await pool.query<{ attempts: number }>(
      'SELECT attempts FROM storage_deletions',
    );
    expect(attempts.rows.every((r) => r.attempts === 1)).toBe(true);
    expect(await drainStorageDeletions(pool, { delete: async () => undefined })).toBe(2);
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

  it('drops old swipe counters and long-finished boosts', async () => {
    const id = await createUser('match-cleanup@example.com');
    await pool.query(
      `INSERT INTO swipe_quotas (user_id, day, likes)
       VALUES ($1, (now() AT TIME ZONE 'UTC')::date - 10, 5), ($1, (now() AT TIME ZONE 'UTC')::date, 2)`,
      [id],
    );
    await pool.query(
      `INSERT INTO profile_boosts (user_id, starts_at, ends_at)
       VALUES ($1, now() - interval '500 days', now() - interval '499 days'),
              ($1, now() - interval '1 hour', now() + interval '1 hour')`,
      [id],
    );
    expect(await cleanupMatchArtifacts(pool)).toEqual({ quotas: 1, boosts: 1 });
  });

  it('drops old discover counters, visits and answered requests', async () => {
    const a = await createUser('discover-cleanup-a@example.com');
    const b = await createUser('discover-cleanup-b@example.com');
    await pool.query(
      `INSERT INTO discover_quotas (user_id, day, message_requests)
       VALUES ($1, (now() AT TIME ZONE 'UTC')::date - 9, 3), ($1, (now() AT TIME ZONE 'UTC')::date, 1)`,
      [a],
    );
    await pool.query(
      `INSERT INTO profile_visits (visitor_id, visited_id, first_visited_at, last_visited_at)
       VALUES ($1, $2, now() - interval '200 days', now() - interval '200 days'), ($2, $1, now(), now())`,
      [a, b],
    );
    await pool.query(
      `INSERT INTO friend_requests (sender_id, recipient_id, status, created_at, responded_at)
       VALUES ($1, $2, 'declined', now() - interval '100 days', now() - interval '95 days'),
              ($2, $1, 'pending', now(), NULL)`,
      [a, b],
    );
    expect(await cleanupDiscoverArtifacts(pool)).toEqual({ quotas: 1, visits: 1, requests: 1 });
  });

  it('fans posts out to followers and friends, and pulls very popular authors', async () => {
    const author = await createUser('fan-author@example.com');
    const follower = await createUser('fan-follower@example.com');
    const friend = await createUser('fan-friend@example.com');
    const stranger = await createUser('fan-stranger@example.com');
    await pool.query('INSERT INTO user_follows (follower_id, followee_id) VALUES ($1, $2)', [
      follower,
      author,
    ]);
    const [a, b] = [author, friend].sort();
    await pool.query('INSERT INTO friendships (user_a, user_b) VALUES ($1, $2)', [a, b]);
    const post = await pool.query<{ id: string }>(
      `INSERT INTO posts (author_id, kind, body) VALUES ($1, 'text', 'hello') RETURNING id`,
      [author],
    );
    const postId = post.rows[0]!.id;
    expect(await fanOutPost(pool, postId)).toEqual({ delivered: 2, pulled: false });
    const inbox = await pool.query<{ user_id: string }>(
      'SELECT user_id FROM feed_items WHERE post_id = $1',
      [postId],
    );
    expect(inbox.rows.map((r) => r.user_id).sort()).toEqual([follower, friend].sort());
    expect(inbox.rows.map((r) => r.user_id)).not.toContain(stranger);

    await pool.query(`UPDATE app_settings SET value = '0' WHERE key = 'social.fanoutMaxFollowers'`);
    const second = await pool.query<{ id: string }>(
      `INSERT INTO posts (author_id, kind, body) VALUES ($1, 'text', 'again') RETURNING id`,
      [author],
    );
    expect(await fanOutPost(pool, second.rows[0]!.id)).toEqual({ delivered: 0, pulled: true });
    const pulled = await pool.query('SELECT 1 FROM feed_pull_authors WHERE author_id = $1', [
      author,
    ]);
    expect(pulled.rowCount).toBe(1);

    await pool.query(`UPDATE posts SET deleted_at = now() WHERE id = $1`, [postId]);
    expect(await trimFeeds(pool)).toBe(2);
  });

  it('publishes a media post once all its media is approved', async () => {
    const author = await createUser('media-author@example.com');
    const post = await pool.query<{ id: string }>(
      `INSERT INTO posts (author_id, kind, moderation_status) VALUES ($1, 'photo', 'pending') RETURNING id`,
      [author],
    );
    const postId = post.rows[0]!.id;
    const media = await pool.query<{ id: string }>(
      `INSERT INTO post_media (post_id, kind, position, object_key, content_type)
       VALUES ($1, 'photo', 0, 'a.jpg', 'image/jpeg'), ($1, 'photo', 1, 'b.jpg', 'image/jpeg') RETURNING id`,
      [postId],
    );
    await approvePostMedia(pool, media.rows[0]!.id);
    const status = () =>
      pool.query<{ s: string }>('SELECT moderation_status AS s FROM posts WHERE id = $1', [postId]);
    expect((await status()).rows[0]!.s).toBe('pending');
    await approvePostMedia(pool, media.rows[1]!.id);
    expect((await status()).rows[0]!.s).toBe('approved');
  });
});
