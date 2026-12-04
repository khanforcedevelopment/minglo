import type { PoolClient } from '@minglo/database';
import type { Queryable } from '../auth/db';

/** Redis channel a realtime gateway subscribes to for one member's devices. */
export const userChannel = (userId: string) => `rt:u:${userId}`;
/** Members allowed to exchange typing signals in a conversation (read by the gateway). */
export const conversationMembersKey = (conversationId: string) => `rt:conv:${conversationId}`;

/**
 * True when `$a` may message `$b` right now: both accounts active, no block in
 * either direction, and a live reason to talk (an active match, an accepted
 * message request or a friendship). Evaluated on every send, so a block or
 * unmatch takes effect immediately.
 */
export const CAN_MESSAGE = (a: string, b: string) => `(
  EXISTS (SELECT 1 FROM users ua WHERE ua.id = ${a} AND ua.status = 'active' AND ua.deleted_at IS NULL)
  AND EXISTS (SELECT 1 FROM users ub WHERE ub.id = ${b} AND ub.status = 'active' AND ub.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM user_blocks bl
                   WHERE (bl.blocker_id = ${a} AND bl.blocked_id = ${b})
                      OR (bl.blocker_id = ${b} AND bl.blocked_id = ${a}))
  AND (
    EXISTS (SELECT 1 FROM matches mt WHERE mt.user_a = LEAST(${a}, ${b}) AND mt.user_b = GREATEST(${a}, ${b})
              AND mt.unmatched_at IS NULL)
    OR EXISTS (SELECT 1 FROM message_requests mr WHERE mr.status = 'accepted'
              AND LEAST(mr.sender_id, mr.recipient_id) = LEAST(${a}, ${b})
              AND GREATEST(mr.sender_id, mr.recipient_id) = GREATEST(${a}, ${b}))
    OR EXISTS (SELECT 1 FROM friendships fr WHERE fr.user_a = LEAST(${a}, ${b}) AND fr.user_b = GREATEST(${a}, ${b}))
  ))`;

/** Why two people can talk, in order of preference; null when they cannot. */
export async function conversationOrigin(
  db: Queryable,
  a: string,
  b: string,
): Promise<'match' | 'request' | 'friend' | null> {
  const { rows } = await db.query<{ ok: boolean; m: boolean; r: boolean }>(
    `SELECT ${CAN_MESSAGE('$1::uuid', '$2::uuid')} AS ok,
            EXISTS (SELECT 1 FROM matches WHERE user_a = LEAST($1::uuid, $2::uuid) AND user_b = GREATEST($1::uuid, $2::uuid)
                      AND unmatched_at IS NULL) AS m,
            EXISTS (SELECT 1 FROM message_requests WHERE status = 'accepted'
                      AND LEAST(sender_id, recipient_id) = LEAST($1::uuid, $2::uuid)
                      AND GREATEST(sender_id, recipient_id) = GREATEST($1::uuid, $2::uuid)) AS r`,
    [a, b],
  );
  const row = rows[0];
  if (!row?.ok) return null;
  return row.m ? 'match' : row.r ? 'request' : 'friend';
}

/** Returns the pair's conversation, creating it (and both member rows) if needed. */
export async function openConversationIn(
  tx: PoolClient,
  a: string,
  b: string,
  origin: 'match' | 'request' | 'friend',
): Promise<string> {
  const [x, y] = [a, b].sort() as [string, string];
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO conversations (user_a, user_b, origin, last_message_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_a, user_b) DO UPDATE SET user_a = EXCLUDED.user_a
     RETURNING id`,
    [x, y, origin],
  );
  const id = rows[0]!.id;
  await tx.query(
    `INSERT INTO conversation_members (conversation_id, user_id, peer_id, last_message_at)
     VALUES ($1, $2, $3, now()), ($1, $3, $2, now())
     ON CONFLICT (conversation_id, user_id) DO NOTHING`,
    [id, x, y],
  );
  return id;
}

export interface NewMessage {
  conversationId: string;
  senderId: string | null;
  kind: 'text' | 'sticker' | 'photo' | 'video' | 'voice' | 'system';
  body?: string | null;
  sticker?: string | null;
  replyToId?: string | null;
  media?: {
    key: string;
    width: number | null;
    height: number | null;
    durationMs: number | null;
  } | null;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  seq: string;
  sender_id: string | null;
  kind: NewMessage['kind'];
  body: string | null;
  sticker: string | null;
  reply_to_id: string | null;
  media_key: string | null;
  media_width: number | null;
  media_height: number | null;
  media_duration_ms: number | null;
  moderation_status: 'pending' | 'approved' | 'rejected';
  created_at: Date;
  deleted_at: Date | null;
}

export const MESSAGE_COLUMNS = `m.id, m.conversation_id, m.seq, m.sender_id, m.kind, m.body, m.sticker,
  m.reply_to_id, m.media_key, m.media_width, m.media_height, m.media_duration_ms,
  m.moderation_status, m.created_at, m.deleted_at`;

/**
 * Appends a message: takes the next sequence number under the conversation's
 * row lock, stores the message and updates both members' inbox state.
 */
export async function insertMessageIn(tx: PoolClient, m: NewMessage): Promise<MessageRow> {
  const seq = await tx.query<{ last_seq: string }>(
    `UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now()
      WHERE id = $1 RETURNING last_seq`,
    [m.conversationId],
  );
  const { rows } = await tx.query<MessageRow>(
    `INSERT INTO messages AS m (conversation_id, seq, sender_id, kind, body, sticker, reply_to_id,
                                media_key, media_width, media_height, media_duration_ms, moderation_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING ${MESSAGE_COLUMNS}`,
    [
      m.conversationId,
      seq.rows[0]!.last_seq,
      m.senderId,
      m.kind,
      m.body ?? null,
      m.sticker ?? null,
      m.replyToId ?? null,
      m.media?.key ?? null,
      m.media?.width ?? null,
      m.media?.height ?? null,
      m.media?.durationMs ?? null,
      m.media ? 'pending' : 'approved',
    ],
  );
  // The sender's own messages never count as unread; a hidden conversation comes back.
  await tx.query(
    `UPDATE conversation_members
        SET last_message_at = now(), hidden = false,
            unread_count = unread_count + CASE WHEN user_id IS DISTINCT FROM $2 THEN 1 ELSE 0 END,
            last_read_seq = CASE WHEN user_id = $2 THEN $3 ELSE last_read_seq END,
            last_delivered_seq = CASE WHEN user_id = $2 THEN $3 ELSE last_delivered_seq END
      WHERE conversation_id = $1`,
    [m.conversationId, m.senderId, seq.rows[0]!.last_seq],
  );
  return rows[0]!;
}
