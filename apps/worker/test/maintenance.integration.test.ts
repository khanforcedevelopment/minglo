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
import {
  type PushMessage,
  approveMessageMedia,
  cleanupMessaging,
  ensurePartitions,
  pushNewMessage,
  pushSocialEvent,
} from '../src/messaging';
import { approvePostMedia, fanOutPost, trimFeeds } from '../src/social';
import { pushIncomingCall, sweepCalls } from '../src/calls';
import { sweepBilling } from '../src/billing';
import { adjustCoins, reconcileCoins } from '../src/coins';
import { cleanupAnalytics, qualifyReferrals } from '../src/growth';
import { sendToUser } from '../src/messaging';
import { sweepLive, terminateLiveStream } from '../src/live';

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

  it('approves message media, pushes without content, and keeps partitions ahead', async () => {
    const a = await createUser('msg-a@minglo.invalid');
    const b = await createUser('msg-b@minglo.invalid');
    await pool.query(
      `INSERT INTO profiles (user_id, display_name, gender, country_code) VALUES ($1, 'Sana', 'woman', 'PK')`,
      [a],
    );
    const [x, y] = [a, b].sort();
    const conv = await pool.query<{ id: string }>(
      `INSERT INTO conversations (user_a, user_b, origin, last_seq) VALUES ($1, $2, 'match', 1) RETURNING id`,
      [x, y],
    );
    const convId = conv.rows[0]!.id;
    await pool.query(
      `INSERT INTO conversation_members (conversation_id, user_id, peer_id) VALUES ($1, $2, $3), ($1, $3, $2)`,
      [convId, a, b],
    );
    const msg = await pool.query<{ id: string }>(
      `INSERT INTO messages (conversation_id, seq, sender_id, kind, media_key, moderation_status)
       VALUES ($1, 1, $2, 'photo', 'chat/x/y.jpg', 'pending') RETURNING id`,
      [convId, a],
    );
    const messageId = msg.rows[0]!.id;

    const published: string[] = [];
    let online = 0;
    const realtime = {
      exists: async () => online,
      publish: async (channel: string) => {
        published.push(channel);
        return 1;
      },
    };
    expect(await approveMessageMedia(pool, messageId, realtime)).toBe(true);
    expect(await approveMessageMedia(pool, messageId, realtime)).toBe(false);
    expect(published.sort()).toEqual([`rt:u:${a}`, `rt:u:${b}`].sort());

    const sent: PushMessage[] = [];
    const push = {
      name: 'test',
      send: async (messages: PushMessage[]) => {
        sent.push(...messages);
        return { invalidTokens: ['ExponentPushToken[dead-device-0000]'] };
      },
    };
    await pool.query(
      `INSERT INTO push_tokens (token, user_id, platform) VALUES
         ('ExponentPushToken[live-device-0000]', $1, 'android'),
         ('ExponentPushToken[dead-device-0000]', $1, 'ios')`,
      [b],
    );
    const event = { messageId, conversationId: convId, senderId: a, recipientId: b, kind: 'photo' };
    online = 1;
    expect(await pushNewMessage(pool, push, realtime, event)).toEqual({
      sent: 0,
      skipped: 'online',
    });
    online = 0;
    expect(await pushNewMessage(pool, push, realtime, event)).toEqual({ sent: 1 });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ title: 'Sana', body: 'sent you a photo' });
    expect(JSON.stringify(sent)).not.toContain('chat/x/y.jpg');
    const left = await pool.query('SELECT token FROM push_tokens WHERE user_id = $1', [b]);
    expect(left.rows).toEqual([{ token: 'ExponentPushToken[live-device-0000]' }]);
    await pool.query(
      `UPDATE conversation_members SET muted_until = now() + interval '1 hour' WHERE user_id = $1`,
      [b],
    );
    expect((await pushNewMessage(pool, push, realtime, event)).skipped).toBe(
      'muted_or_unavailable',
    );
    expect(
      await pushSocialEvent(pool, push, 'match.created', { matchId: 'm', userIds: [a, b] }),
    ).toBe(1);

    expect(await ensurePartitions(pool)).toBeGreaterThanOrEqual(0);
    const parts = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhparent
        WHERE c.relname = 'messages'`,
    );
    expect(Number(parts.rows[0]!.n)).toBeGreaterThanOrEqual(5); // default + 4 months
    await pool.query(
      `INSERT INTO message_send_keys (sender_id, client_id, message_id, conversation_id, created_at)
       VALUES ($1, gen_random_uuid(), gen_random_uuid(), $2, now() - interval '8 days')`,
      [a, convId],
    );
    expect(await cleanupMessaging(pool)).toEqual({ sendKeys: 1 });
  });

  it('pushes incoming calls, turns unanswered calls into missed, ends overlong calls and alerts on spend', async () => {
    const a = await createUser('call-a@minglo.invalid');
    const b = await createUser('call-b@minglo.invalid');
    await pool.query(
      `INSERT INTO profiles (user_id, display_name, gender, country_code) VALUES ($1, 'Zara', 'woman', 'PK')`,
      [a],
    );
    const [x, y] = [a, b].sort();
    const conv = await pool.query<{ id: string }>(
      `INSERT INTO conversations (user_a, user_b, origin) VALUES ($1, $2, 'match') RETURNING id`,
      [x, y],
    );
    const insertCall = async (status: string, created: string, answered: string | null) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO calls (conversation_id, caller_id, callee_id, kind, status, provider, channel,
                            caller_uid, callee_uid, created_at, answered_at)
         VALUES ($1, $2, $3, 'video', $4, 'agora', encode(gen_random_bytes(18), 'hex'), 11, 22,
                 now() - $5::interval, now() - $6::interval) RETURNING id`,
        [conv.rows[0]!.id, a, b, status, created, answered],
      );
      return rows[0]!.id;
    };
    await pool.query(
      `INSERT INTO push_tokens (token, user_id, platform) VALUES ('ExponentPushToken[callee-0000]', $1, 'android')`,
      [b],
    );
    const sent: PushMessage[] = [];
    const push = {
      name: 'test',
      send: async (messages: PushMessage[]) => {
        sent.push(...messages);
        return { invalidTokens: [] };
      },
    };
    const published: { channel: string; frame: string }[] = [];
    const realtime = {
      exists: async () => 1,
      publish: async (channel: string, frame: string) => {
        published.push({ channel, frame });
        return 1;
      },
    };
    const logger = { warn: () => undefined, info: () => undefined };

    const ringing = await insertCall('ringing', '5 seconds', null);
    // Pushed even while the callee has a socket open (the app may be in the background).
    expect(
      await pushIncomingCall(pool, push, {
        callId: ringing,
        callerId: a,
        calleeId: b,
        kind: 'video',
      }),
    ).toEqual({ sent: 1 });
    expect(sent[0]).toMatchObject({
      title: 'Zara',
      body: 'Incoming video call',
      data: { type: 'call', callId: ringing },
    });

    const stale = await insertCall('ringing', '2 minutes', null);
    const long = await insertCall('accepted', '3 hours', '3 hours');
    await pool.query(
      `UPDATE app_settings SET value = '10' WHERE key = 'calls.monthlyBudgetMinutes'`,
    );
    const result = await sweepCalls(pool, { push, realtime, logger });
    expect(result).toEqual({ missed: 1, ended: 1, alerts: 3 });

    const rows = await pool.query<{
      id: string;
      status: string;
      end_reason: string;
      duration_seconds: number;
    }>('SELECT id, status, end_reason, duration_seconds FROM calls WHERE id = ANY($1::uuid[])', [
      [ringing, stale, long],
    ]);
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    expect(byId.get(ringing)?.status).toBe('ringing');
    expect(byId.get(stale)).toMatchObject({ status: 'missed', end_reason: 'timeout' });
    expect(byId.get(long)).toMatchObject({ status: 'ended', end_reason: 'max_duration' });
    expect(byId.get(long)!.duration_seconds).toBe(120 * 60);
    expect(sent.at(-1)).toMatchObject({ body: 'Missed video call', data: { type: 'missed_call' } });
    expect(
      published
        .filter((p) => p.channel === `rt:u:${b}`)
        .map((p) => JSON.parse(p.frame).data.status)
        .sort(),
    ).toEqual(['ended', 'missed']);
    // Missed pushes are not sent for calls no longer ringing.
    expect(
      await pushIncomingCall(pool, push, {
        callId: stale,
        callerId: a,
        calleeId: b,
        kind: 'video',
      }),
    ).toEqual({ sent: 0, skipped: 'not_ringing' });

    const usage = await pool.query('SELECT participant_minutes FROM call_usage_daily');
    expect(usage.rows[0]?.participant_minutes).toBe(240);
    // Alerts fire once per threshold per month.
    expect((await sweepCalls(pool, { push, realtime, logger })).alerts).toBe(0);
    const alerts = await pool.query('SELECT threshold_pct FROM call_spending_alerts ORDER BY 1');
    expect(alerts.rows.map((r) => r.threshold_pct)).toEqual([50, 80, 100]);
  });

  it('ends silent or overlong streams, meters usage, alerts on spend and lets moderators terminate', async () => {
    const host = await createUser('live-host@minglo.invalid');
    const host2 = await createUser('live-host2@minglo.invalid');
    const host3 = await createUser('live-host3@minglo.invalid');
    const guest = await createUser('live-guest@minglo.invalid');
    const stream = async (hostId: string, started: string, seen: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO live_streams (host_id, title, provider, channel, host_uid, started_at, host_seen_at)
         VALUES ($1, 'Test', 'agora', encode(gen_random_bytes(18), 'hex'), 7,
                 now() - $2::interval, now() - $3::interval) RETURNING id`,
        [hostId, started, seen],
      );
      return rows[0]!.id;
    };
    const healthy = await stream(host, '10 minutes', '10 seconds');
    const silent = await stream(host2, '10 minutes', '5 minutes');
    const overlong = await stream(host3, '5 hours', '5 seconds');
    await pool.query(
      `INSERT INTO live_participants (stream_id, user_id, role, uid) VALUES ($1, $2, 'guest', 99)`,
      [healthy, guest],
    );
    await pool.query(
      `INSERT INTO live_guest_requests (stream_id, user_id, status) VALUES ($1, $2, 'pending')`,
      [silent, guest],
    );
    await pool.query(`UPDATE app_settings SET value = '4' WHERE key = 'live.monthlyBudgetMinutes'`);

    const published: { channel: string; frame: string }[] = [];
    const deleted: string[] = [];
    const link = {
      publish: async (channel: string, frame: string) => {
        published.push({ channel, frame });
        return 1;
      },
      del: async (...keys: string[]) => {
        deleted.push(...keys);
        return keys.length;
      },
      // Two viewers are watching the healthy stream.
      zcount: async (key: string) => (key === `live:viewers:${healthy}` ? 2 : 0),
    };
    const warnings: unknown[] = [];
    const logger = { warn: (o: unknown) => warnings.push(o), info: () => undefined };

    const result = await sweepLive(pool, { link, logger });
    expect(result).toEqual({ ended: 2, broadcasterMinutes: 2, viewerMinutes: 2, alerts: 3 });
    const ended = await pool.query<{ id: string; end_reason: string; status: string }>(
      `SELECT id, end_reason, status FROM live_streams WHERE id = ANY($1::uuid[]) ORDER BY end_reason`,
      [[silent, overlong]],
    );
    expect(ended.rows.map((r) => [r.id, r.end_reason, r.status])).toEqual([
      [silent, 'host_lost', 'ended'],
      [overlong, 'max_duration', 'ended'],
    ]);
    expect(published.map((p) => p.channel).sort()).toEqual(
      [`rt:live:${silent}`, `rt:live:${overlong}`].sort(),
    );
    expect(deleted).toContain(`rt:live:members:${silent}`);
    const req = await pool.query<{ status: string }>(
      'SELECT status FROM live_guest_requests WHERE stream_id = $1',
      [silent],
    );
    expect(req.rows[0]?.status).toBe('cancelled');
    const usage = await pool.query<{
      broadcaster_minutes: number;
      viewer_minutes: number;
      streams: number;
    }>(
      `SELECT broadcaster_minutes, viewer_minutes, streams FROM live_usage_daily WHERE provider = 'agora'`,
    );
    // Host + one guest publishing, two viewers, for one minute; streams started today.
    expect(usage.rows[0]).toMatchObject({ broadcaster_minutes: 2, viewer_minutes: 2 });
    const alerts = await pool.query<{ threshold_pct: number }>(
      'SELECT threshold_pct FROM live_spending_alerts ORDER BY threshold_pct',
    );
    expect(alerts.rows.map((r) => r.threshold_pct)).toEqual([50, 80, 100]);
    expect(warnings).toHaveLength(3);
    expect((await sweepLive(pool, { link, logger })).alerts).toBe(0);

    // Emergency termination by a moderator.
    published.length = 0;
    expect(
      await terminateLiveStream(pool, link, {
        streamId: healthy,
        adminId: null,
        reason: 'Nudity reported by several viewers',
      }),
    ).toBe(true);
    expect(
      await terminateLiveStream(pool, link, { streamId: healthy, adminId: null, reason: 'again' }),
    ).toBe(false);
    const t = await pool.query<{ status: string; end_reason: string }>(
      'SELECT status, end_reason FROM live_streams WHERE id = $1',
      [healthy],
    );
    expect(t.rows[0]).toEqual({ status: 'terminated', end_reason: 'moderator' });
    const action = await pool.query<{ action: string; actor_role: string; target_user_id: string }>(
      'SELECT action, actor_role, target_user_id FROM live_moderation_actions WHERE stream_id = $1',
      [healthy],
    );
    expect(action.rows).toEqual([
      { action: 'terminate', actor_role: 'moderator', target_user_id: host },
    ]);
    const event = await pool.query(
      `SELECT 1 FROM outbox_events WHERE event_type = 'live.terminated' AND aggregate_id = $1`,
      [healthy],
    );
    expect(event.rowCount).toBe(1);
    expect(JSON.parse(published[0]!.frame)).toMatchObject({
      type: 'live.ended',
      data: { streamId: healthy, status: 'terminated' },
    });
  });

  it('closes subscriptions whose expiry was missed and turns off incognito without VIP', async () => {
    const lapsed = await createUser('billing-lapsed@minglo.invalid');
    const vip = await createUser('billing-vip@minglo.invalid');
    const free = await createUser('billing-free@minglo.invalid');
    const sub = async (userId: string, tier: string, expires: string, status = 'active') => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO store_subscriptions (user_id, store, environment, product_id, tier,
           original_transaction_id, status, purchased_at, expires_at, last_event_at)
         VALUES ($1, 'app_store', 'production', 'minglo_' || $2 || '_monthly', $2,
                 encode(gen_random_bytes(8), 'hex'), $4, now() - interval '40 days',
                 now() + $3::interval, now() - interval '1 day')
         RETURNING id`,
        [userId, tier, expires, status],
      );
      await pool.query(
        `INSERT INTO membership_grants (user_id, tier, source, starts_at, ends_at, subscription_id)
         VALUES ($1, $2, 'purchase', now() - interval '40 days', now() + $3::interval, $4)`,
        [userId, tier, expires, rows[0]!.id],
      );
      return rows[0]!.id;
    };
    const old = await sub(lapsed, 'vip', '-2 days');
    const current = await sub(vip, 'vip', '20 days');
    for (const id of [lapsed, vip, free]) {
      await pool.query(
        `INSERT INTO user_preferences (user_id, incognito) VALUES ($1, true)
         ON CONFLICT (user_id) DO UPDATE SET incognito = true`,
        [id],
      );
    }

    const result = await sweepBilling(pool);
    expect(result).toEqual({ expired: 1, incognitoOff: 2 });
    const subs = await pool.query<{ id: string; status: string; will_renew: boolean }>(
      'SELECT id, status, will_renew FROM store_subscriptions WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[old, current]],
    );
    expect(Object.fromEntries(subs.rows.map((r) => [r.id, r.status]))).toEqual({
      [old]: 'expired',
      [current]: 'active',
    });
    const grants = await pool.query<{ revoked: boolean }>(
      'SELECT revoked_at IS NOT NULL AS revoked FROM membership_grants WHERE subscription_id = $1',
      [old],
    );
    expect(grants.rows[0]!.revoked).toBe(true);
    const prefs = await pool.query<{ user_id: string; incognito: boolean }>(
      'SELECT user_id, incognito FROM user_preferences WHERE user_id = ANY($1::uuid[])',
      [[lapsed, vip, free]],
    );
    expect(Object.fromEntries(prefs.rows.map((r) => [r.user_id, r.incognito]))).toEqual({
      [lapsed]: false,
      [vip]: true,
      [free]: false,
    });
    expect(await sweepBilling(pool)).toEqual({ expired: 0, incognitoOff: 0 });
  });

  it('reconciles coin ledgers, flags gift farming and audits admin adjustments', async () => {
    const payer = await createUser('coins-payer@minglo.invalid');
    const star = await createUser('coins-star@minglo.invalid');
    await pool.query(
      `SELECT * FROM apply_coin_delta($1, 500, 'purchase', 'coin_purchase', 'p1', 'purchase:test:p1', NULL)`,
      [payer],
    );
    expect(await reconcileCoins(pool)).toEqual({ mismatches: 0, farming: 0 });

    // Five brand-new accounts gifting the same person in a day.
    for (let i = 0; i < 5; i++) {
      const sender = await createUser(`coins-new-${i}@minglo.invalid`);
      const { rows } = await pool.query<{ ledger_id: string }>(
        `SELECT * FROM apply_coin_delta($1, 100, 'purchase', 'coin_purchase', $2, $3, NULL)`,
        [sender, `p-${i}`, `purchase:test:${i}`],
      );
      const spent = await pool.query<{ ledger_id: string }>(
        `SELECT * FROM apply_coin_delta($1, -10, 'gift', 'gift', 'rose', $2, NULL)`,
        [sender, `gift:test:${i}`],
      );
      expect(rows[0]).toBeDefined();
      await pool.query(
        `INSERT INTO gift_transactions (sender_id, recipient_id, gift_id, coins, context, ledger_id, idempotency_key)
         VALUES ($1, $2, 'rose', 10, 'profile', $3, $4)`,
        [sender, star, spent.rows[0]!.ledger_id, `k-${i}-abcdef`],
      );
    }
    // A wallet edited outside the ledger function is caught.
    await pool.query('UPDATE coin_wallets SET balance = balance + 1 WHERE user_id = $1', [payer]);
    expect(await reconcileCoins(pool)).toEqual({ mismatches: 1, farming: 1 });
    const flags = await pool.query<{ user_id: string; kind: string }>(
      `SELECT user_id, kind FROM coin_fraud_flags WHERE resolved_at IS NULL ORDER BY kind`,
    );
    expect(flags.rows).toEqual([
      { user_id: star, kind: 'gift_farming' },
      { user_id: payer, kind: 'ledger_mismatch' },
    ]);
    await pool.query('UPDATE coin_wallets SET balance = balance - 1 WHERE user_id = $1', [payer]);

    const role = async (key: string) =>
      (await pool.query<{ id: number }>('SELECT id FROM admin_roles WHERE key = $1', [key]))
        .rows[0]!.id;
    const finance = await pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role_id) VALUES ('fin@minglo.invalid', 'Finance', $1) RETURNING id`,
      [await role('finance')],
    );
    const support = await pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role_id) VALUES ('sup@minglo.invalid', 'Support', $1) RETURNING id`,
      [await role('support')],
    );
    const adminId = finance.rows[0]!.id;
    await expect(
      adjustCoins(pool, {
        userId: payer,
        delta: 50,
        adminId: support.rows[0]!.id,
        reason: 'goodwill credit',
      }),
    ).rejects.toThrow(/not allowed/);
    await expect(
      adjustCoins(pool, { userId: payer, delta: 50, adminId, reason: 'no' }),
    ).rejects.toThrow(/reason/);
    await expect(
      adjustCoins(pool, { userId: payer, delta: -100_000, adminId, reason: 'remove fraud coins' }),
    ).rejects.toMatchObject({ code: 'MC001' });
    const done = await adjustCoins(pool, {
      userId: payer,
      delta: 50,
      adminId,
      reason: 'goodwill credit',
    });
    expect(done.balance).toBe(550);
    const audit = await pool.query(
      `SELECT action, target_id, metadata->>'delta' AS delta FROM admin_audit_logs WHERE admin_user_id = $1`,
      [adminId],
    );
    expect(audit.rows).toEqual([{ action: 'coins.adjust', target_id: payer, delta: '50' }]);
    const adj = await pool.query('SELECT reason FROM coin_admin_adjustments WHERE user_id = $1', [
      payer,
    ]);
    expect(adj.rows).toEqual([{ reason: 'goodwill credit' }]);
    expect((await reconcileCoins(pool)).mismatches).toBe(0);
  });

  it('pays referrals only when the new account qualifies, within caps, and skips muted push categories', async () => {
    const inviter = await createUser('ref-inviter@example.com');
    const profile = async (id: string, completion: number) =>
      pool.query(
        `INSERT INTO profiles (user_id, display_name, gender, country_code, completion_percent)
         VALUES ($1, 'Ref', 'woman', 'PK', $2)`,
        [id, completion],
      );
    const joined = async (
      email: string,
      opts: { verified?: boolean; completion?: number; ageHours?: number } = {},
    ) => {
      const id = await createUser(email);
      if (opts.verified !== false) {
        await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [id]);
      }
      await profile(id, opts.completion ?? 80);
      await pool.query(
        `INSERT INTO referrals (referrer_id, referred_id, code, created_at)
         VALUES ($1, $2, 'ABCDEFGH', now() - make_interval(hours => $3))`,
        [inviter, id, opts.ageHours ?? 30],
      );
      return id;
    };
    const ok = await joined('ref-ok@example.com');
    const tooSoon = await joined('ref-soon@example.com', { ageHours: 2 });
    const unverified = await joined('ref-unverified@example.com', { verified: false });
    const stale = await joined('ref-stale@example.com', { completion: 10, ageHours: 15 * 24 });
    const twin = await joined('ref-twin@example.com');
    await pool.query(
      `INSERT INTO user_devices (user_id, installation_hash, platform) VALUES ($1, 'same-phone', 'android'), ($2, 'same-phone', 'android')`,
      [inviter, twin],
    );
    expect(await qualifyReferrals(pool)).toEqual({ rewarded: 1, rejected: 2, waiting: 1 });
    const status = async (id: string) =>
      (
        await pool.query<{ status: string; reject_reason: string | null }>(
          'SELECT status, reject_reason FROM referrals WHERE referred_id = $1',
          [id],
        )
      ).rows[0];
    expect(await status(ok)).toEqual({ status: 'rewarded', reject_reason: null });
    expect(await status(tooSoon)).toEqual({ status: 'pending', reject_reason: null });
    expect(await status(unverified)).toEqual({ status: 'pending', reject_reason: null });
    expect(await status(stale)).toEqual({
      status: 'rejected',
      reject_reason: 'not_qualified_in_time',
    });
    expect(await status(twin)).toEqual({ status: 'rejected', reject_reason: 'same_device' });
    const points = await pool.query<{ user_id: string; points: number; reason: string }>(
      `SELECT user_id, points, reason FROM reward_ledger WHERE reason LIKE 'referral.%' ORDER BY reason`,
    );
    expect(points.rows).toEqual([
      { user_id: inviter, points: 50, reason: 'referral.inviter' },
      { user_id: ok, points: 20, reason: 'referral.joined' },
    ]);
    // Running again pays nothing twice.
    expect((await qualifyReferrals(pool)).rewarded).toBe(0);

    // Daily cap: with the cap at 1, the next qualified referral is refused.
    await pool.query(
      `UPDATE app_settings SET value = jsonb_set(value, '{maxPerDay}', '1') WHERE key = 'growth.referral'`,
    );
    const capped = await joined('ref-capped@example.com');
    await qualifyReferrals(pool);
    expect(await status(capped)).toEqual({ status: 'rejected', reject_reason: 'referrer_cap' });

    // Analytics older than the retention window are removed.
    await pool.query(
      `INSERT INTO analytics_events (anonymous_id, name, occurred_at, received_at)
       VALUES (gen_random_uuid(), 'app.opened', now() - interval '200 days', now() - interval '200 days'),
              (gen_random_uuid(), 'app.opened', now(), now())`,
    );
    expect(await cleanupAnalytics(pool)).toBe(1);

    // Push categories a member turned off are skipped; marketing is off unless chosen.
    const sent: PushMessage[] = [];
    const push = {
      name: 'test',
      send: async (m: PushMessage[]) => {
        sent.push(...m);
        return { invalidTokens: [] };
      },
    };
    await pool.query(
      `INSERT INTO push_tokens (token, user_id, platform) VALUES ('ExponentPushToken[ref-device-0001]', $1, 'android')`,
      [ok],
    );
    const msg = { title: 'Minglo', body: 'hi', data: { type: 'test' } };
    expect(await sendToUser(pool, push, ok, msg, 'gifts')).toBe(1);
    expect(await sendToUser(pool, push, ok, msg, 'marketing')).toBe(0);
    await pool.query(
      `INSERT INTO notification_preferences (user_id, gifts, marketing) VALUES ($1, false, true)`,
      [ok],
    );
    expect(await sendToUser(pool, push, ok, msg, 'gifts')).toBe(0);
    expect(await sendToUser(pool, push, ok, msg, 'marketing')).toBe(1);
    expect(sent).toHaveLength(2);
  });
});
