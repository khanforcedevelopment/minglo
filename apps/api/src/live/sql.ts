import type { Queryable } from '../auth/db';
import { userChannel } from '../messaging/sql';

export interface StreamRow {
  id: string;
  host_id: string;
  title: string;
  country_code: string | null;
  status: 'live' | 'ended' | 'terminated';
  provider: string;
  channel: string;
  host_uid: number;
  started_at: Date;
  host_seen_at: Date;
  ended_at: Date | null;
  end_reason: string | null;
  viewer_count: number;
  peak_viewers: number;
  like_count: string;
  comment_count: number;
  comments_enabled: boolean;
  flagged_at: Date | null;
}

export const STREAM_COLUMNS = `s.id, s.host_id, s.title, s.country_code, s.status, s.provider, s.channel,
  s.host_uid, s.started_at, s.host_seen_at, s.ended_at, s.end_reason, s.viewer_count, s.peak_viewers,
  s.like_count, s.comment_count, s.comments_enabled, s.flagged_at`;

/** Room channel: comments, likes, guests and stats for everyone watching. */
export const liveRoom = (streamId: string) => `rt:live:${streamId}`;
/** Set of members the realtime gateway lets into the room. */
export const liveMembersKey = (streamId: string) => `rt:live:members:${streamId}`;
/** Sorted set of viewers by last heartbeat (ms). */
export const liveViewersKey = (streamId: string) => `live:viewers:${streamId}`;

/** A viewer who has not sent a heartbeat for this long is no longer counted. */
export const VIEWER_STALE_MS = 75_000;
/** Viewer tokens are short so removing someone cuts them off quickly. */
export const VIEWER_TOKEN_TTL_SECONDS = 600;

/** Neither person has blocked the other, and the viewer was not removed from the stream. */
export const CAN_SEE_STREAM = (viewer: string, alias = 's') => `
  NOT EXISTS (SELECT 1 FROM user_blocks b
               WHERE (b.blocker_id = ${viewer} AND b.blocked_id = ${alias}.host_id)
                  OR (b.blocker_id = ${alias}.host_id AND b.blocked_id = ${viewer}))
  AND NOT EXISTS (SELECT 1 FROM live_participants lp
                   WHERE lp.stream_id = ${alias}.id AND lp.user_id = ${viewer} AND lp.removed)`;

/** Minimal Redis surface the live helpers need (ioredis satisfies it). */
export interface LiveRedis {
  publish(channel: string, message: string): Promise<unknown>;
  srem(key: string, ...members: string[]): Promise<unknown>;
  zrem(key: string, ...members: string[]): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

export const frame = (type: string, data: unknown) => JSON.stringify({ type, data });

/** Ends a stream (host, system or moderator) and returns the row, or null if it was not live. */
export async function closeStreamIn(
  tx: Queryable,
  streamId: string,
  status: 'ended' | 'terminated',
  reason: string,
  adminId: string | null = null,
): Promise<StreamRow | null> {
  const { rows } = await tx.query<StreamRow>(
    `UPDATE live_streams s SET status = $2, ended_at = now(), end_reason = $3,
            terminated_by = $4, viewer_count = 0
      WHERE s.id = $1 AND s.status = 'live'
      RETURNING ${STREAM_COLUMNS}`,
    [streamId, status, reason, adminId],
  );
  const row = rows[0] ?? null;
  if (row) {
    await tx.query(
      `UPDATE live_guest_requests SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE 'ended' END,
              decided_at = now()
        WHERE stream_id = $1 AND status IN ('pending', 'accepted')`,
      [streamId],
    );
  }
  return row;
}

/** Tells everyone in the room the stream is over and drops its Redis state. */
export async function announceClosed(redis: LiveRedis, row: StreamRow): Promise<void> {
  await redis
    .publish(
      liveRoom(row.id),
      frame('live.ended', { streamId: row.id, status: row.status, endReason: row.end_reason }),
    )
    .catch(() => 0);
  await redis.del(liveViewersKey(row.id), liveMembersKey(row.id)).catch(() => 0);
}

/**
 * After a block: whoever is in the other person's live stream is taken out
 * of the room (the join check refuses them from now on) and a guest loses
 * their seat.
 */
export async function dropFromLiveBetween(
  db: Queryable,
  redis: LiveRedis,
  a: string,
  b: string,
): Promise<void> {
  const { rows } = await db.query<{ id: string; host_id: string }>(
    `SELECT id, host_id FROM live_streams WHERE status = 'live' AND host_id = ANY($1::uuid[])`,
    [[a, b]],
  );
  for (const s of rows) {
    const other = s.host_id === a ? b : a;
    const guest = await db.query(
      `UPDATE live_participants SET role = 'viewer' WHERE stream_id = $1 AND user_id = $2 AND role = 'guest'`,
      [s.id, other],
    );
    await db.query(
      `UPDATE live_guest_requests SET status = 'ended', decided_at = now()
        WHERE stream_id = $1 AND user_id = $2 AND status IN ('pending', 'accepted')`,
      [s.id, other],
    );
    await redis.zrem(liveViewersKey(s.id), other).catch(() => 0);
    await redis.srem(liveMembersKey(s.id), other).catch(() => 0);
    await redis
      .publish(liveRoom(s.id), frame('live.kick', { streamId: s.id, userId: other }))
      .catch(() => 0);
    await redis
      .publish(
        userChannel(other),
        frame('live.moderated', {
          streamId: s.id,
          action: (guest.rowCount ?? 0) > 0 ? 'remove_guest' : 'remove',
        }),
      )
      .catch(() => 0);
  }
}
