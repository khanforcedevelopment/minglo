import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import { containsContactInfo } from '@minglo/security';
import type {
  LiveAvailability,
  LiveComment,
  LiveCommentPage,
  LiveGuest,
  LiveGuestRequest,
  LiveJoin,
  LivePerson,
  LiveRole,
  LiveStream,
  LiveStreamPage,
  LiveViewer,
} from '@minglo/types';
import type {
  LiveCommentInput,
  LiveCommentsQuery,
  LiveListQuery,
  LiveModerateInput,
  LiveSettingsInput,
  ReportMessageInput,
  StartLiveInput,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { RiskService } from '../auth/risk.service';
import { AppError, Errors } from '../common/app-error';
import { decodeKeyset, encodeKeyset } from '../discover/people';
import { PG_POOL, REDIS } from '../infra/tokens';
import { SafetyService } from '../match/safety.service';
import { userChannel } from '../messaging/sql';
import { RTC_PROVIDER, type RtcProvider } from '../calls/rtc';
import { FeaturesService } from '../profiles/features.service';
import { ProfileService } from '../profiles/profile.service';
import { type LiveConfig, LiveConfigService } from './settings';
import {
  CAN_SEE_STREAM,
  STREAM_COLUMNS,
  type StreamRow,
  VIEWER_STALE_MS,
  VIEWER_TOKEN_TTL_SECONDS,
  announceClosed,
  closeStreamIn,
  frame,
  liveMembersKey,
  liveRoom,
  liveViewersKey,
} from './sql';

const FLAG = 'live.enabled';
const UID_MAX = 2 ** 31 - 1;
const notFound = () => new AppError(404, 'LIVE_NOT_FOUND', 'This live stream is not available.');
const notHost = () => Errors.forbidden('LIVE_HOST_ONLY', 'Only the host can do that.');
const regionError = () =>
  Errors.forbidden('LIVE_NOT_AVAILABLE_IN_REGION', 'Live is not available in your region yet.');

interface ParticipantRow {
  user_id: string;
  role: LiveRole;
  uid: number;
  muted: boolean;
  removed: boolean;
}

/**
 * Minglo Live. Video goes from the host's phone to the RTC provider's edge
 * network and on to viewers; this service only signs tokens and keeps stream
 * state, comments, guests and moderation. Nothing is recorded.
 */
@Injectable()
export class LiveService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RTC_PROVIDER) private readonly rtc: RtcProvider,
    private readonly features: FeaturesService,
    private readonly risk: RiskService,
    private readonly config: LiveConfigService,
    private readonly profiles: ProfileService,
    private readonly safety: SafetyService,
  ) {}

  /* ------------------------------ availability ----------------------------- */

  async availability(userId: string): Promise<LiveAvailability> {
    if (!(await this.features.enabled(FLAG))) {
      return { watch: false, host: false, reason: 'disabled' };
    }
    if (!this.rtc.available) return { watch: false, host: false, reason: 'provider' };
    const config = await this.config.get();
    if (!(await this.inAllowedRegion(userId, config))) {
      return { watch: false, host: false, reason: 'region' };
    }
    const reason = await this.hostBlocker(userId, config);
    return { watch: true, host: reason === null, reason };
  }

  /* -------------------------------- discovery ------------------------------ */

  async list(userId: string, q: LiveListQuery): Promise<LiveStreamPage> {
    await this.requireWatch(userId);
    const cursor = decodeKeyset(q.cursor);
    const params: unknown[] = [userId];
    const where = [`s.status = 'live'`, CAN_SEE_STREAM('$1')];
    let country = q.country ?? null;
    if (q.tab === 'nearby' && !country) {
      const { rows } = await this.pool.query<{ country_code: string }>(
        'SELECT country_code FROM profiles WHERE user_id = $1',
        [userId],
      );
      country = rows[0]?.country_code ?? null;
    }
    if (country) {
      params.push(country);
      where.push(`s.country_code = $${params.length}`);
    }
    if (q.tab === 'following') {
      where.push(
        `EXISTS (SELECT 1 FROM user_follows f WHERE f.follower_id = $1 AND f.followee_id = s.host_id)`,
      );
    }
    const byNew = q.tab === 'new' || q.tab === 'following';
    if (cursor) {
      if (byNew) {
        params.push(String(cursor.k), cursor.id);
        where.push(
          `(s.started_at, s.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
        );
      } else {
        params.push(Number(cursor.k), cursor.id);
        where.push(
          `(s.viewer_count, s.id) < ($${params.length - 1}::int, $${params.length}::uuid)`,
        );
      }
    }
    params.push(q.limit + 1);
    const { rows } = await this.pool.query<StreamRow>(
      `SELECT ${STREAM_COLUMNS} FROM live_streams s
        WHERE ${where.join(' AND ')}
        ORDER BY ${byNew ? 's.started_at DESC, s.id DESC' : 's.viewer_count DESC, s.id DESC'}
        LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const items = await this.views(userId, page);
    const last = page[page.length - 1];
    return {
      items,
      nextCursor:
        rows.length > q.limit && last
          ? encodeKeyset({
              k: byNew ? last.started_at.toISOString() : last.viewer_count,
              id: last.id,
            })
          : null,
    };
  }

  async get(userId: string, streamId: string): Promise<LiveStream> {
    await this.features.require(FLAG);
    const row = await this.visibleStream(userId, streamId, false);
    const [view] = await this.views(userId, [row]);
    return view!;
  }

  /* --------------------------------- hosting ------------------------------- */

  async start(userId: string, input: StartLiveInput): Promise<LiveJoin> {
    await this.features.require(FLAG);
    if (!this.rtc.available) throw Errors.notConfigured('Live streaming');
    const config = await this.config.get();
    if (!(await this.inAllowedRegion(userId, config))) throw regionError();
    const blocker = await this.hostBlocker(userId, config);
    if (blocker === 'verification') {
      throw Errors.forbidden('LIVE_VERIFICATION_REQUIRED', 'Verify your profile to go live.');
    }
    if (blocker === 'account_age') {
      throw Errors.forbidden('LIVE_ACCOUNT_TOO_NEW', 'Your account is too new to go live.');
    }
    if (blocker === 'capacity') {
      throw new AppError(503, 'LIVE_AT_CAPACITY', 'Too many streams are live. Try again soon.');
    }
    if (blocker === 'budget') {
      throw new AppError(503, 'LIVE_BUDGET_REACHED', 'Live is paused for now. Try again later.');
    }
    if (containsContactInfo(input.title)) {
      throw new AppError(
        422,
        'CONTACT_INFO_NOT_ALLOWED',
        'Please keep contact details out of titles.',
      );
    }
    await this.risk.enforce(`live:start:${userId}`, 10, 86_400, 'LIVE_RATE_LIMITED');

    const row = await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`live:host:${userId}`]);
      const existing = await tx.query(
        `SELECT 1 FROM live_streams WHERE host_id = $1 AND status = 'live'`,
        [userId],
      );
      if ((existing.rowCount ?? 0) > 0) {
        throw Errors.conflict('ALREADY_LIVE', 'You are already live. End that stream first.');
      }
      const hostUid = randomInt(1, UID_MAX);
      const { rows } = await tx.query<StreamRow>(
        `INSERT INTO live_streams AS s (host_id, title, country_code, provider, channel, host_uid)
         VALUES ($1, $2, (SELECT country_code FROM profiles WHERE user_id = $1), $3, $4, $5)
         RETURNING ${STREAM_COLUMNS}`,
        [userId, input.title, this.rtc.name, randomBytes(18).toString('base64url'), hostUid],
      );
      const stream = rows[0]!;
      await tx.query(
        `INSERT INTO live_participants (stream_id, user_id, role, uid) VALUES ($1, $2, 'host', $3)`,
        [stream.id, userId, hostUid],
      );
      await insertOutboxEvent(tx, {
        aggregateType: 'live',
        aggregateId: stream.id,
        eventType: 'live.started',
        payload: { streamId: stream.id, hostId: userId },
      });
      return stream;
    });
    await this.redis.sadd(liveMembersKey(row.id), userId);
    await this.redis.expire(liveMembersKey(row.id), (config.maxMinutes + 60) * 60);
    const [view] = await this.views(userId, [row]);
    return this.joinView(view!, row, { role: 'host', uid: row.host_uid, muted: false });
  }

  async end(userId: string, streamId: string): Promise<LiveStream> {
    const row = await withTransaction(this.pool, async (tx) => {
      const stream = await this.lockStream(tx, streamId);
      if (stream.host_id !== userId) throw notHost();
      return (await closeStreamIn(tx, streamId, 'ended', 'host_ended')) ?? stream;
    });
    await announceClosed(this.redis, row);
    const [view] = await this.views(userId, [row]);
    return view!;
  }

  async settings(userId: string, streamId: string, input: LiveSettingsInput): Promise<LiveStream> {
    const stream = await this.hostStream(userId, streamId);
    const { rows } = await this.pool.query<StreamRow>(
      `UPDATE live_streams s SET comments_enabled = $2 WHERE s.id = $1 RETURNING ${STREAM_COLUMNS}`,
      [stream.id, input.commentsEnabled],
    );
    await this.logAction(stream.id, userId, input.commentsEnabled ? 'comments_on' : 'comments_off');
    await this.room(stream.id, 'live.settings', {
      streamId: stream.id,
      commentsEnabled: input.commentsEnabled,
    });
    const [view] = await this.views(userId, rows);
    return view!;
  }

  /* -------------------------------- watching ------------------------------- */

  async join(userId: string, streamId: string): Promise<LiveJoin> {
    await this.requireWatch(userId);
    const row = await this.visibleStream(userId, streamId, true);
    const participant = await this.upsertParticipant(row, userId);
    if (participant.role !== 'host') {
      await this.redis.zadd(liveViewersKey(row.id), Date.now(), userId);
    }
    await this.redis.sadd(liveMembersKey(row.id), userId);
    const [view] = await this.views(userId, [row]);
    return this.joinView(view!, row, participant);
  }

  /** Fresh RTC token; refused once someone has been removed. */
  async token(userId: string, streamId: string): Promise<LiveJoin> {
    return this.join(userId, streamId);
  }

  async leave(userId: string, streamId: string): Promise<void> {
    const { rows } = await this.pool.query<{ role: LiveRole }>(
      'SELECT role FROM live_participants WHERE stream_id = $1 AND user_id = $2',
      [streamId, userId],
    );
    if (rows[0]?.role === 'guest') await this.leaveGuest(userId, streamId);
    if (rows[0]?.role === 'host') return;
    await this.redis.zrem(liveViewersKey(streamId), userId);
    await this.redis.srem(liveMembersKey(streamId), userId);
  }

  /**
   * Sent every 30 s while watching or hosting. The host's heartbeat keeps the
   * stream alive (the worker ends streams whose host went silent) and
   * refreshes the viewer count everyone sees.
   */
  async heartbeat(userId: string, streamId: string) {
    const { rows } = await this.pool.query<StreamRow & ParticipantRow>(
      `SELECT ${STREAM_COLUMNS}, p.role, p.removed
         FROM live_streams s JOIN live_participants p ON p.stream_id = s.id AND p.user_id = $2
        WHERE s.id = $1`,
      [streamId, userId],
    );
    const row = rows[0];
    if (!row) throw notFound();
    if (row.removed) throw Errors.forbidden('LIVE_REMOVED', 'You were removed from this stream.');
    if (row.status !== 'live') {
      return { viewerCount: 0, likeCount: Number(row.like_count), status: row.status };
    }
    if (row.role === 'host') {
      const key = liveViewersKey(streamId);
      await this.redis.zremrangebyscore(key, '-inf', Date.now() - VIEWER_STALE_MS);
      const viewers = await this.redis.zcard(key);
      const updated = await this.pool.query<{ viewer_count: number; like_count: string }>(
        `UPDATE live_streams SET host_seen_at = now(), viewer_count = $2,
                peak_viewers = greatest(peak_viewers, $2)
          WHERE id = $1 RETURNING viewer_count, like_count`,
        [streamId, viewers],
      );
      const u = updated.rows[0]!;
      await this.room(streamId, 'live.stats', {
        streamId,
        viewerCount: u.viewer_count,
        likeCount: Number(u.like_count),
      });
      return { viewerCount: u.viewer_count, likeCount: Number(u.like_count), status: row.status };
    }
    await this.redis.zadd(liveViewersKey(streamId), Date.now(), userId);
    await this.redis.sadd(liveMembersKey(streamId), userId);
    return { viewerCount: row.viewer_count, likeCount: Number(row.like_count), status: row.status };
  }

  async follow(userId: string, streamId: string, on: boolean): Promise<void> {
    await this.features.require(FLAG);
    const row = await this.visibleStream(userId, streamId, false);
    if (row.host_id === userId) throw Errors.validation({ streamId: 'That is your own stream' });
    if (!on) {
      await this.pool.query(
        'DELETE FROM user_follows WHERE follower_id = $1 AND followee_id = $2',
        [userId, row.host_id],
      );
      return;
    }
    const { rowCount } = await this.pool.query(
      `INSERT INTO user_follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, row.host_id],
    );
    if (rowCount) {
      await insertOutboxEvent(this.pool, {
        aggregateType: 'user',
        aggregateId: row.host_id,
        eventType: 'user.followed',
        payload: { followerId: userId, followeeId: row.host_id },
      });
    }
  }

  /* -------------------------------- comments ------------------------------- */

  async comments(userId: string, streamId: string, q: LiveCommentsQuery): Promise<LiveCommentPage> {
    await this.features.require(FLAG);
    const row = await this.visibleStream(userId, streamId, false);
    const cursor = decodeKeyset(q.cursor);
    const params: unknown[] = [row.id, userId];
    let where = '';
    if (cursor) {
      params.push(String(cursor.k), cursor.id);
      where = `AND (c.created_at, c.id) < ($3::timestamptz, $4::uuid)`;
    }
    params.push(q.limit + 1);
    const { rows } = await this.pool.query<{
      id: string;
      user_id: string;
      body: string;
      created_at: Date;
    }>(
      `SELECT c.id, c.user_id, c.body, c.created_at FROM live_comments c
        WHERE c.stream_id = $1 AND NOT c.hidden ${where}
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $2 AND b.blocked_id = c.user_id)
                              OR (b.blocker_id = c.user_id AND b.blocked_id = $2))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const people = await this.people(page.map((c) => c.user_id));
    const last = page[page.length - 1];
    return {
      items: page.map((c) => ({
        id: c.id,
        streamId: row.id,
        user: people.get(c.user_id)!,
        body: c.body,
        createdAt: c.created_at.toISOString(),
      })),
      nextCursor:
        rows.length > q.limit && last
          ? encodeKeyset({ k: last.created_at.toISOString(), id: last.id })
          : null,
    };
  }

  async comment(userId: string, streamId: string, input: LiveCommentInput): Promise<LiveComment> {
    await this.features.require(FLAG);
    const config = await this.config.get();
    const row = await this.visibleStream(userId, streamId, true);
    const p = await this.participant(row.id, userId);
    if (!p) throw Errors.conflict('LIVE_NOT_JOINED', 'Join the stream first.');
    if (p.removed) throw Errors.forbidden('LIVE_REMOVED', 'You were removed from this stream.');
    if (p.muted) throw Errors.forbidden('LIVE_MUTED', 'The host turned off your comments.');
    if (!row.comments_enabled && p.role !== 'host') {
      throw Errors.forbidden('LIVE_COMMENTS_OFF', 'Comments are turned off.');
    }
    if (containsContactInfo(input.body)) {
      throw new AppError(
        422,
        'CONTACT_INFO_NOT_ALLOWED',
        'Please keep contact details out of comments.',
      );
    }
    await this.risk.enforce(
      `live:comment:${row.id}:${userId}`,
      config.commentsPerMinute,
      60,
      'LIVE_COMMENT_RATE_LIMITED',
    );
    const { rows } = await this.pool.query<{ id: string; created_at: Date }>(
      `WITH c AS (INSERT INTO live_comments (stream_id, user_id, body) VALUES ($1, $2, $3)
                  RETURNING id, created_at),
            u AS (UPDATE live_streams SET comment_count = comment_count + 1 WHERE id = $1)
       SELECT id, created_at FROM c`,
      [row.id, userId, input.body],
    );
    const people = await this.people([userId]);
    const comment: LiveComment = {
      id: rows[0]!.id,
      streamId: row.id,
      user: people.get(userId)!,
      body: input.body,
      createdAt: rows[0]!.created_at.toISOString(),
    };
    await this.room(row.id, 'live.comment', comment);
    return comment;
  }

  /** The host hides any comment; anyone can delete their own. */
  async hideComment(userId: string, streamId: string, commentId: string): Promise<void> {
    const { rows } = await this.pool.query<{ user_id: string; host_id: string }>(
      `SELECT c.user_id, s.host_id FROM live_comments c JOIN live_streams s ON s.id = c.stream_id
        WHERE c.id = $1 AND c.stream_id = $2`,
      [commentId, streamId],
    );
    const c = rows[0];
    if (!c || (c.user_id !== userId && c.host_id !== userId)) {
      throw new AppError(404, 'COMMENT_NOT_FOUND', 'Comment not found.');
    }
    await this.pool.query('UPDATE live_comments SET hidden = true WHERE id = $1', [commentId]);
    if (c.host_id === userId && c.user_id !== userId) {
      await this.logAction(streamId, userId, 'hide_comment', c.user_id);
    }
    await this.room(streamId, 'live.comment.hidden', { streamId, commentId });
  }

  async like(userId: string, streamId: string, count: number): Promise<void> {
    await this.features.require(FLAG);
    const row = await this.visibleStream(userId, streamId, true);
    const p = await this.participant(row.id, userId);
    if (!p || p.removed) throw Errors.conflict('LIVE_NOT_JOINED', 'Join the stream first.');
    await this.risk.enforce(`live:like:${userId}`, 30, 60, 'LIVE_RATE_LIMITED');
    await this.pool.query('UPDATE live_streams SET like_count = like_count + $2 WHERE id = $1', [
      row.id,
      count,
    ]);
    await this.room(row.id, 'live.likes', { streamId: row.id, count });
  }

  /* --------------------------------- guests -------------------------------- */

  async requestGuest(userId: string, streamId: string): Promise<LiveGuestRequest> {
    await this.features.require(FLAG);
    const row = await this.visibleStream(userId, streamId, true);
    const p = await this.participant(row.id, userId);
    if (!p) throw Errors.conflict('LIVE_NOT_JOINED', 'Join the stream first.');
    if (p.removed) throw Errors.forbidden('LIVE_REMOVED', 'You were removed from this stream.');
    if (p.role !== 'viewer') throw Errors.conflict('ALREADY_GUEST', 'You are already on screen.');
    await this.risk.enforce(`live:guest:${row.id}:${userId}`, 5, 600, 'LIVE_RATE_LIMITED');
    let id: string;
    let createdAt: Date;
    try {
      const { rows } = await this.pool.query<{ id: string; created_at: Date }>(
        `INSERT INTO live_guest_requests (stream_id, user_id) VALUES ($1, $2) RETURNING id, created_at`,
        [row.id, userId],
      );
      id = rows[0]!.id;
      createdAt = rows[0]!.created_at;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('GUEST_REQUEST_EXISTS', 'You already asked to join.');
      }
      throw err;
    }
    const people = await this.people([userId]);
    const request: LiveGuestRequest = {
      id,
      streamId: row.id,
      user: people.get(userId)!,
      status: 'pending',
      createdAt: createdAt.toISOString(),
    };
    await this.toUser(row.host_id, 'live.guestRequest', request);
    return request;
  }

  /** Cancels your pending request, or steps down from a guest seat. */
  async leaveGuest(userId: string, streamId: string): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `UPDATE live_guest_requests SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE 'ended' END,
                decided_at = now()
          WHERE stream_id = $1 AND user_id = $2 AND status IN ('pending', 'accepted')`,
        [streamId, userId],
      );
      await tx.query(
        `UPDATE live_participants SET role = 'viewer' WHERE stream_id = $1 AND user_id = $2 AND role = 'guest'`,
        [streamId, userId],
      );
    });
    await this.publishGuests(streamId);
  }

  async guestRequests(userId: string, streamId: string): Promise<LiveGuestRequest[]> {
    const stream = await this.hostStream(userId, streamId);
    const { rows } = await this.pool.query<{ id: string; user_id: string; created_at: Date }>(
      `SELECT id, user_id, created_at FROM live_guest_requests
        WHERE stream_id = $1 AND status = 'pending' ORDER BY created_at LIMIT 100`,
      [stream.id],
    );
    const people = await this.people(rows.map((r) => r.user_id));
    return rows.map((r) => ({
      id: r.id,
      streamId: stream.id,
      user: people.get(r.user_id)!,
      status: 'pending',
      createdAt: r.created_at.toISOString(),
    }));
  }

  async decideGuest(
    userId: string,
    streamId: string,
    requestId: string,
    accept: boolean,
  ): Promise<LiveGuestRequest> {
    const config = await this.config.get();
    const result = await withTransaction(this.pool, async (tx) => {
      const stream = await this.lockStream(tx, streamId);
      if (stream.host_id !== userId) throw notHost();
      if (stream.status !== 'live') throw notFound();
      const { rows } = await tx.query<{ user_id: string; status: string; created_at: Date }>(
        `SELECT user_id, status, created_at FROM live_guest_requests
          WHERE id = $1 AND stream_id = $2 FOR UPDATE`,
        [requestId, streamId],
      );
      const req = rows[0];
      if (!req) throw new AppError(404, 'GUEST_REQUEST_NOT_FOUND', 'Request not found.');
      if (req.status !== 'pending') {
        throw Errors.conflict('GUEST_REQUEST_CLOSED', 'This request was already answered.');
      }
      let status: 'accepted' | 'declined' = accept ? 'accepted' : 'declined';
      if (accept) {
        const guests = await tx.query(
          `SELECT 1 FROM live_participants WHERE stream_id = $1 AND role = 'guest'`,
          [streamId],
        );
        if ((guests.rowCount ?? 0) >= config.maxGuests) {
          throw Errors.conflict('GUEST_SEATS_FULL', 'All guest seats are taken.');
        }
        const promoted = await tx.query(
          `UPDATE live_participants SET role = 'guest'
            WHERE stream_id = $1 AND user_id = $2 AND role = 'viewer' AND NOT removed`,
          [streamId, req.user_id],
        );
        if ((promoted.rowCount ?? 0) === 0) status = 'declined';
      }
      await tx.query(
        `UPDATE live_guest_requests SET status = $2, decided_at = now() WHERE id = $1`,
        [requestId, status],
      );
      return { userId: req.user_id, status, createdAt: req.created_at };
    });
    await this.toUser(result.userId, 'live.guestDecision', {
      streamId,
      requestId,
      status: result.status,
    });
    if (result.status === 'accepted') await this.publishGuests(streamId);
    const people = await this.people([result.userId]);
    return {
      id: requestId,
      streamId,
      user: people.get(result.userId)!,
      status: result.status,
      createdAt: result.createdAt.toISOString(),
    };
  }

  async removeGuest(userId: string, streamId: string, guestId: string): Promise<void> {
    const stream = await this.hostStream(userId, streamId);
    const { rowCount } = await this.pool.query(
      `UPDATE live_participants SET role = 'viewer' WHERE stream_id = $1 AND user_id = $2 AND role = 'guest'`,
      [stream.id, guestId],
    );
    if (!rowCount) throw new AppError(404, 'GUEST_NOT_FOUND', 'That person is not a guest.');
    await this.pool.query(
      `UPDATE live_guest_requests SET status = 'ended', decided_at = now()
        WHERE stream_id = $1 AND user_id = $2 AND status = 'accepted'`,
      [stream.id, guestId],
    );
    await this.logAction(stream.id, userId, 'remove_guest', guestId);
    await this.toUser(guestId, 'live.moderated', { streamId: stream.id, action: 'remove_guest' });
    await this.publishGuests(stream.id);
  }

  /* ------------------------------- moderation ------------------------------ */

  async viewers(userId: string, streamId: string): Promise<LiveViewer[]> {
    const stream = await this.hostStream(userId, streamId);
    const ids = await this.redis.zrangebyscore(
      liveViewersKey(stream.id),
      Date.now() - VIEWER_STALE_MS,
      '+inf',
      'LIMIT',
      0,
      200,
    );
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<ParticipantRow>(
      `SELECT user_id, role, uid, muted, removed FROM live_participants
        WHERE stream_id = $1 AND user_id = ANY($2::uuid[]) AND NOT removed`,
      [stream.id, ids],
    );
    const people = await this.people(rows.map((r) => r.user_id));
    return rows.map((r) => ({ ...people.get(r.user_id)!, role: r.role, muted: r.muted }));
  }

  /** Host mutes, unmutes or removes someone in their own stream. */
  async moderate(userId: string, streamId: string, input: LiveModerateInput): Promise<void> {
    const stream = await this.hostStream(userId, streamId);
    if (input.userId === userId) throw Errors.validation({ userId: 'That is you' });
    const p = await this.participant(stream.id, input.userId);
    if (!p) throw new AppError(404, 'VIEWER_NOT_FOUND', 'That person is not in your stream.');
    if (input.action === 'remove') {
      await withTransaction(this.pool, async (tx) => {
        await tx.query(
          `UPDATE live_participants SET removed = true, role = 'viewer' WHERE stream_id = $1 AND user_id = $2`,
          [stream.id, input.userId],
        );
        await tx.query(
          `UPDATE live_guest_requests SET status = 'ended', decided_at = now()
            WHERE stream_id = $1 AND user_id = $2 AND status IN ('pending', 'accepted')`,
          [stream.id, input.userId],
        );
      });
      await this.redis.zrem(liveViewersKey(stream.id), input.userId);
      await this.redis.srem(liveMembersKey(stream.id), input.userId);
      await this.room(stream.id, 'live.kick', { streamId: stream.id, userId: input.userId });
      if (p.role === 'guest') await this.publishGuests(stream.id);
    } else {
      await this.pool.query(
        'UPDATE live_participants SET muted = $3 WHERE stream_id = $1 AND user_id = $2',
        [stream.id, input.userId, input.action === 'mute'],
      );
    }
    await this.logAction(stream.id, userId, input.action, input.userId);
    await this.toUser(input.userId, 'live.moderated', {
      streamId: stream.id,
      action: input.action,
    });
  }

  /**
   * Report a stream. Enough distinct reports flag it for moderators
   * (`live.escalated` outbox event); a moderator can then end it at once.
   */
  async report(userId: string, streamId: string, input: ReportMessageInput) {
    await this.features.require(FLAG);
    const config = await this.config.get();
    const { rows } = await this.pool.query<StreamRow>(
      `SELECT ${STREAM_COLUMNS} FROM live_streams s WHERE s.id = $1`,
      [streamId],
    );
    const row = rows[0];
    if (!row || row.host_id === userId) throw notFound();
    await this.risk.enforce(`report:${userId}`, 20, 86_400, 'REPORT_RATE_LIMITED');
    let reportId: string;
    try {
      const inserted = await this.pool.query<{ id: string }>(
        `INSERT INTO user_reports (reporter_id, reported_id, reason, details, context, live_stream_id)
         VALUES ($1, $2, $3, $4, 'live', $5) RETURNING id`,
        [userId, row.host_id, input.reason, input.details || null, streamId],
      );
      reportId = inserted.rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('ALREADY_REPORTED', 'You already reported this stream.');
      }
      throw err;
    }
    const count = await this.pool.query<{ n: number }>(
      `SELECT count(DISTINCT reporter_id)::int AS n FROM user_reports WHERE live_stream_id = $1`,
      [streamId],
    );
    const reports = count.rows[0]?.n ?? 0;
    if (reports >= config.reportsToEscalate && row.status === 'live') {
      await withTransaction(this.pool, async (tx) => {
        const flagged = await tx.query(
          `UPDATE live_streams SET flagged_at = now() WHERE id = $1 AND flagged_at IS NULL`,
          [streamId],
        );
        if ((flagged.rowCount ?? 0) === 0) return;
        await tx.query(
          `INSERT INTO live_moderation_actions (stream_id, actor_role, action, target_user_id, reason)
           VALUES ($1, 'system', 'escalate', $2, $3)`,
          [streamId, row.host_id, `${reports} reports`],
        );
        await insertOutboxEvent(tx, {
          aggregateType: 'live',
          aggregateId: streamId,
          eventType: 'live.escalated',
          payload: { streamId, hostId: row.host_id, reports },
        });
      });
    }
    if (input.alsoBlock) await this.safety.block(userId, row.host_id);
    return { reportId };
  }

  /* -------------------------------- helpers -------------------------------- */

  private async requireWatch(userId: string): Promise<LiveConfig> {
    await this.features.require(FLAG);
    if (!this.rtc.available) throw Errors.notConfigured('Live streaming');
    const config = await this.config.get();
    if (!(await this.inAllowedRegion(userId, config))) throw regionError();
    return config;
  }

  /** Why this member cannot host right now, or null. */
  private async hostBlocker(
    userId: string,
    config: LiveConfig,
  ): Promise<LiveAvailability['reason']> {
    const { rows } = await this.pool.query<{
      verified: boolean;
      age_days: number;
      live_now: number;
      minutes: number;
    }>(
      `SELECT coalesce(p.is_verified, false) AS verified,
              floor(extract(epoch FROM now() - u.created_at) / 86400)::int AS age_days,
              (SELECT count(*)::int FROM live_streams WHERE status = 'live') AS live_now,
              (SELECT coalesce(sum(broadcaster_minutes + viewer_minutes), 0)::int FROM live_usage_daily
                WHERE day >= date_trunc('month', current_date)) AS minutes
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    const r = rows[0];
    if (!r) return 'verification';
    if (config.hostRequiresVerification && !r.verified) return 'verification';
    if (r.age_days < config.hostMinAccountDays) return 'account_age';
    if (r.live_now >= config.maxConcurrentStreams) return 'capacity';
    if (
      config.stopAtBudget &&
      config.monthlyBudgetMinutes > 0 &&
      r.minutes >= config.monthlyBudgetMinutes
    ) {
      return 'budget';
    }
    return null;
  }

  /** Profile country and the most recent device country must both be on the allow-list. */
  private async inAllowedRegion(userId: string, config: LiveConfig): Promise<boolean> {
    if (config.allowedCountries.length === 0) return false;
    const { rows } = await this.pool.query<{ countries: string[] }>(
      `SELECT array_remove(ARRAY[p.country_code::text,
                (SELECT d.last_country::text FROM user_devices d
                  WHERE d.user_id = u.id AND d.last_country IS NOT NULL
                  ORDER BY d.last_seen_at DESC LIMIT 1)], NULL) AS countries
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    const countries = rows[0]?.countries ?? [];
    return countries.length > 0 && countries.every((c) => config.allowedCountries.includes(c));
  }

  private async visibleStream(userId: string, streamId: string, liveOnly: boolean) {
    const { rows } = await this.pool.query<StreamRow>(
      `SELECT ${STREAM_COLUMNS} FROM live_streams s
        WHERE s.id = $1 AND (s.host_id = $2 OR (${CAN_SEE_STREAM('$2')}))`,
      [streamId, userId],
    );
    const row = rows[0];
    if (!row) throw notFound();
    if (liveOnly && row.status !== 'live') {
      throw new AppError(410, 'LIVE_ENDED', 'This live stream has ended.');
    }
    return row;
  }

  private async hostStream(userId: string, streamId: string): Promise<StreamRow> {
    await this.features.require(FLAG);
    const { rows } = await this.pool.query<StreamRow>(
      `SELECT ${STREAM_COLUMNS} FROM live_streams s WHERE s.id = $1`,
      [streamId],
    );
    const row = rows[0];
    if (!row) throw notFound();
    if (row.host_id !== userId) throw notHost();
    if (row.status !== 'live') throw new AppError(410, 'LIVE_ENDED', 'This live stream has ended.');
    return row;
  }

  private async lockStream(tx: Queryable, streamId: string): Promise<StreamRow> {
    const { rows } = await tx.query<StreamRow>(
      `SELECT ${STREAM_COLUMNS} FROM live_streams s WHERE s.id = $1 FOR UPDATE`,
      [streamId],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private async participant(streamId: string, userId: string): Promise<ParticipantRow | null> {
    const { rows } = await this.pool.query<ParticipantRow>(
      `SELECT user_id, role, uid, muted, removed FROM live_participants WHERE stream_id = $1 AND user_id = $2`,
      [streamId, userId],
    );
    return rows[0] ?? null;
  }

  private async upsertParticipant(row: StreamRow, userId: string): Promise<ParticipantRow> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { rows } = await this.pool.query<ParticipantRow & { inserted: boolean }>(
          `INSERT INTO live_participants (stream_id, user_id, role, uid) VALUES ($1, $2, 'viewer', $3)
           ON CONFLICT (stream_id, user_id) DO UPDATE SET last_joined_at = now()
           RETURNING user_id, role, uid, muted, removed, (xmax = 0) AS inserted`,
          [row.id, userId, randomInt(1, UID_MAX)],
        );
        const p = rows[0]!;
        if (p.removed) throw Errors.forbidden('LIVE_REMOVED', 'You were removed from this stream.');
        if (p.inserted) {
          await this.pool.query(
            'UPDATE live_streams SET total_viewers = total_viewers + 1 WHERE id = $1',
            [row.id],
          );
        }
        return p;
      } catch (err) {
        // A random uid collided with another viewer's; try another.
        if ((err as { constraint?: string }).constraint === 'live_participants_stream_id_uid_key') {
          continue;
        }
        throw err;
      }
    }
    throw new AppError(503, 'LIVE_JOIN_FAILED', 'Could not join. Try again.');
  }

  private joinView(
    stream: LiveStream,
    row: StreamRow,
    p: Pick<ParticipantRow, 'role' | 'uid' | 'muted'>,
  ): LiveJoin {
    const publisher = p.role !== 'viewer';
    const creds = this.rtc.issue(row.channel, p.uid, {
      publisher,
      ...(publisher ? {} : { ttlSeconds: VIEWER_TOKEN_TTL_SECONDS }),
    });
    return {
      stream,
      role: p.role,
      muted: p.muted,
      rtc: {
        provider: 'agora',
        appId: creds.appId,
        channel: row.channel,
        uid: p.uid,
        publisher,
        token: creds.token,
        expiresAt: creds.expiresAt.toISOString(),
      },
    };
  }

  /** Name and badge only: comment authors and guests are shown to everyone in the room. */
  private async people(ids: string[]): Promise<Map<string, LivePerson>> {
    const unique = [...new Set(ids)];
    const map = new Map<string, LivePerson>();
    if (unique.length === 0) return map;
    const { rows } = await this.pool.query<{
      user_id: string;
      display_name: string | null;
      is_verified: boolean | null;
    }>('SELECT user_id, display_name, is_verified FROM profiles WHERE user_id = ANY($1::uuid[])', [
      unique,
    ]);
    const byId = new Map(rows.map((r) => [r.user_id, r]));
    for (const id of unique) {
      const r = byId.get(id);
      map.set(id, {
        userId: id,
        displayName: r?.display_name ?? 'Minglo member',
        verified: r?.is_verified ?? false,
        photoUrl: null,
      });
    }
    return map;
  }

  private async views(viewerId: string, rows: StreamRow[]): Promise<LiveStream[]> {
    if (rows.length === 0) return [];
    const streamIds = rows.map((r) => r.id);
    const hostIds = [...new Set(rows.map((r) => r.host_id))];
    const [guests, follows, hosts, names] = await Promise.all([
      this.pool.query<{ stream_id: string; user_id: string; uid: number }>(
        `SELECT stream_id, user_id, uid FROM live_participants
          WHERE stream_id = ANY($1::uuid[]) AND role = 'guest' ORDER BY joined_at`,
        [streamIds],
      ),
      this.pool.query<{ followee_id: string }>(
        `SELECT followee_id FROM user_follows WHERE follower_id = $1 AND followee_id = ANY($2::uuid[])`,
        [viewerId, hostIds],
      ),
      this.profiles.getManyPublic(viewerId, hostIds),
      this.people(hostIds),
    ]);
    const guestPeople = await this.people(guests.rows.map((g) => g.user_id));
    const following = new Set(follows.rows.map((f) => f.followee_id));
    const hostProfiles = new Map(hosts.map((h) => [h.userId, h]));
    return rows.map((r) => {
      const profile = hostProfiles.get(r.host_id);
      const fallback = names.get(r.host_id)!;
      const host: LivePerson = profile
        ? {
            userId: r.host_id,
            displayName: profile.displayName,
            verified: profile.verified,
            photoUrl: profile.photos[0]?.thumbUrl ?? null,
          }
        : fallback;
      const g: LiveGuest[] = guests.rows
        .filter((x) => x.stream_id === r.id)
        .map((x) => ({ ...guestPeople.get(x.user_id)!, uid: x.uid }));
      return {
        id: r.id,
        title: r.title,
        status: r.status,
        countryCode: r.country_code,
        host,
        hostUid: r.host_uid,
        guests: g,
        viewerCount: r.viewer_count,
        likeCount: Number(r.like_count),
        commentCount: r.comment_count,
        commentsEnabled: r.comments_enabled,
        startedAt: r.started_at.toISOString(),
        endedAt: r.ended_at?.toISOString() ?? null,
        endReason: r.end_reason,
        following: following.has(r.host_id),
      };
    });
  }

  private async publishGuests(streamId: string): Promise<void> {
    const { rows } = await this.pool.query<{ user_id: string; uid: number }>(
      `SELECT user_id, uid FROM live_participants WHERE stream_id = $1 AND role = 'guest' ORDER BY joined_at`,
      [streamId],
    );
    const people = await this.people(rows.map((r) => r.user_id));
    await this.room(streamId, 'live.guests', {
      streamId,
      guests: rows.map((r) => ({ ...people.get(r.user_id)!, uid: r.uid })),
    });
  }

  private async logAction(
    streamId: string,
    actorId: string,
    action: string,
    targetId: string | null = null,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO live_moderation_actions (stream_id, actor_id, actor_role, action, target_user_id)
       VALUES ($1, $2, 'host', $3, $4)`,
      [streamId, actorId, action, targetId],
    );
  }

  private room(streamId: string, type: string, data: unknown) {
    return this.redis.publish(liveRoom(streamId), frame(type, data)).catch(() => 0);
  }

  private toUser(userId: string, type: string, data: unknown) {
    return this.redis.publish(userChannel(userId), frame(type, data)).catch(() => 0);
  }
}
