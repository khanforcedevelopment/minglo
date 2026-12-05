import type { Logger } from '@minglo/observability';
import type { Db } from './social';

/** What the worker needs from Redis for messaging (presence and realtime hints). */
export interface RealtimeLink {
  exists(key: string): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
}

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** Lets the app open the right screen; never contains message text. */
  data: Record<string, string>;
}

export interface PushProvider {
  readonly name: string;
  /** Returns tokens the push service says are no longer valid. */
  send(messages: PushMessage[]): Promise<{ invalidTokens: string[] }>;
}

export const userChannel = (userId: string) => `rt:u:${userId}`;
const presenceKey = (userId: string) => `presence:user:${userId}`;

const KIND_TEXT: Record<string, string> = {
  text: 'sent you a message',
  sticker: 'sent you a sticker',
  photo: 'sent you a photo',
  video: 'sent you a video',
  voice: 'sent you a voice note',
};

/**
 * Dev auto-approval for message media. The sender already sees their file;
 * the recipient's devices are told to refresh so the file appears.
 */
export async function approveMessageMedia(
  db: Db,
  messageId: string,
  realtime?: RealtimeLink,
): Promise<boolean> {
  const { rows } = await db.query<{ conversation_id: string }>(
    `UPDATE messages SET moderation_status = 'approved'
      WHERE id = $1 AND moderation_status = 'pending' RETURNING conversation_id`,
    [messageId],
  );
  const conversationId = rows[0]?.conversation_id;
  if (!conversationId) return false;
  if (realtime) {
    const members = await db.query<{ user_id: string }>(
      'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
      [conversationId],
    );
    const frame = JSON.stringify({ type: 'conversation.updated', data: { conversationId } });
    for (const m of members.rows) {
      await realtime.publish(userChannel(m.user_id), frame).catch(() => 0);
    }
  }
  return true;
}

/** Push categories a member can turn off (see notification_preferences). */
export type PushCategory =
  'messages' | 'matches' | 'calls' | 'gifts' | 'social' | 'live' | 'rewards' | 'marketing';

/** Defaults when a member never changed their preferences: marketing is opt-in. */
const CATEGORY_DEFAULT: Record<PushCategory, boolean> = {
  messages: true,
  matches: true,
  calls: true,
  gifts: true,
  social: true,
  live: true,
  rewards: true,
  marketing: false,
};

export async function wantsPush(db: Db, userId: string, category: PushCategory): Promise<boolean> {
  const { rows } = await db.query<{ on: boolean }>(
    `SELECT ${category} AS on FROM notification_preferences WHERE user_id = $1`,
    [userId],
  );
  return rows[0]?.on ?? CATEGORY_DEFAULT[category];
}

export async function sendToUser(
  db: Db,
  push: PushProvider,
  userId: string,
  message: Omit<PushMessage, 'to'>,
  category?: PushCategory,
): Promise<number> {
  if (category && !(await wantsPush(db, userId, category))) return 0;
  const tokens = await db.query<{ token: string }>(
    'SELECT token FROM push_tokens WHERE user_id = $1 ORDER BY last_seen_at DESC LIMIT 10',
    [userId],
  );
  if (tokens.rows.length === 0) return 0;
  const mine = new Set(tokens.rows.map((t) => t.token));
  const result = await push.send(tokens.rows.map((t) => ({ ...message, to: t.token })));
  const invalid = result.invalidTokens.filter((t) => mine.has(t));
  if (invalid.length > 0) {
    await db.query('DELETE FROM push_tokens WHERE token = ANY($1::text[])', [invalid]);
  }
  return tokens.rows.length - invalid.length;
}

/**
 * Push for a new message: skipped when the recipient is connected (the open
 * socket already delivered it), muted the chat, or can no longer see it. The
 * notification names the sender but never includes the message text.
 */
export async function pushNewMessage(
  db: Db,
  push: PushProvider,
  realtime: RealtimeLink | undefined,
  event: {
    messageId: string;
    conversationId: string;
    senderId: string;
    recipientId: string;
    kind: string;
  },
): Promise<{ sent: number; skipped?: string }> {
  if (realtime && (await realtime.exists(presenceKey(event.recipientId))) > 0) {
    return { sent: 0, skipped: 'online' };
  }
  const { rows } = await db.query<{ display_name: string | null }>(
    `SELECT p.display_name FROM conversation_members cm
       JOIN profiles p ON p.user_id = cm.peer_id
       JOIN messages m ON m.conversation_id = cm.conversation_id AND m.id = $3 AND m.deleted_at IS NULL
      WHERE cm.conversation_id = $1 AND cm.user_id = $2
        AND (cm.muted_until IS NULL OR cm.muted_until < now())
        AND NOT EXISTS (SELECT 1 FROM user_blocks b
                         WHERE (b.blocker_id = cm.user_id AND b.blocked_id = cm.peer_id)
                            OR (b.blocker_id = cm.peer_id AND b.blocked_id = cm.user_id))`,
    [event.conversationId, event.recipientId, event.messageId],
  );
  if (!rows[0]) return { sent: 0, skipped: 'muted_or_unavailable' };
  const sent = await sendToUser(
    db,
    push,
    event.recipientId,
    {
      title: rows[0].display_name ?? 'Minglo',
      body: KIND_TEXT[event.kind] ?? 'sent you a message',
      data: { type: 'message', conversationId: event.conversationId },
    },
    'messages',
  );
  return { sent };
}

/** Pushes for new matches and message requests (no personal content beyond a first name). */
export async function pushSocialEvent(
  db: Db,
  push: PushProvider,
  name: 'match.created' | 'message_request.created' | 'message_request.accepted',
  payload: Record<string, unknown>,
): Promise<number> {
  const str = (k: string) => (typeof payload[k] === 'string' ? (payload[k] as string) : null);
  if (name === 'match.created') {
    const ids = Array.isArray(payload.userIds) ? (payload.userIds as unknown[]) : [];
    const [a, b] = ids.filter((x): x is string => typeof x === 'string');
    if (!a || !b) return 0;
    let sent = 0;
    for (const [to, from] of [
      [a, b],
      [b, a],
    ] as const) {
      sent += await sendToUser(
        db,
        push,
        to,
        {
          title: 'Minglo',
          body: "It's a match! Say hello.",
          data: { type: 'match', userId: from },
        },
        'matches',
      );
    }
    return sent;
  }
  const to = name === 'message_request.created' ? str('recipientId') : str('senderId');
  if (!to) return 0;
  return sendToUser(
    db,
    push,
    to,
    {
      title: 'Minglo',
      body:
        name === 'message_request.created'
          ? 'You have a new message request.'
          : 'Your message request was accepted.',
      data: {
        type: name === 'message_request.created' ? 'message_request' : 'conversation',
        ...(str('conversationId') ? { conversationId: str('conversationId')! } : {}),
      },
    },
    'matches',
  );
}

/** Keeps the next months of message (and audit log) partitions in place. */
export async function ensurePartitions(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT public.ensure_monthly_partitions('messages', current_date, 4)
          + public.ensure_monthly_partitions('admin_audit_logs', current_date, 3) AS n`,
  );
  return Number(rows[0]?.n ?? 0);
}

/** Idempotency keys only need to outlive client retries. */
export async function cleanupMessaging(db: Db): Promise<{ sendKeys: number }> {
  const r = await db.query(
    `DELETE FROM message_send_keys WHERE created_at < now() - interval '7 days'`,
  );
  return { sendKeys: r.rowCount ?? 0 };
}

/** Development provider: records that a push would be sent, without token or content. */
export function createLogPushProvider(logger: Pick<Logger, 'info'>): PushProvider {
  return {
    name: 'log',
    async send(messages) {
      logger.info(
        { count: messages.length },
        '[DEV ONLY] push notification not sent (log provider)',
      );
      return { invalidTokens: [] };
    },
  };
}

/** Expo push service (https://docs.expo.dev/push-notifications/sending-notifications/). */
export function createExpoPushProvider(
  accessToken?: string,
  fetchImpl: typeof fetch = fetch,
): PushProvider {
  return {
    name: 'expo',
    async send(messages) {
      const invalidTokens: string[] = [];
      for (let i = 0; i < messages.length; i += 100) {
        const batch = messages.slice(i, i + 100);
        const res = await fetchImpl('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify(batch.map((m) => ({ ...m, sound: 'default', priority: 'high' }))),
        });
        if (!res.ok) throw new Error(`Expo push failed (${res.status})`);
        const body = (await res.json()) as {
          data?: Array<{ status: string; details?: { error?: string } }>;
        };
        body.data?.forEach((ticket, j) => {
          if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
            invalidTokens.push(batch[j]!.to);
          }
        });
      }
      return { invalidTokens };
    },
  };
}
