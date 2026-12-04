import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type {
  ChatMessage,
  Conversation,
  ConversationPage,
  ConversationPeer,
  MessagePage,
} from '@minglo/types';
import type {
  ConversationListQuery,
  ConversationSettingsInput,
  MessageListQuery,
  PushTokenInput,
  ReceiptsInput,
  ReportMessageInput,
  SendMessageInput,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { insertOutboxEvent } from '../auth/db';
import { RiskService } from '../auth/risk.service';
import { AppError, Errors } from '../common/app-error';
import { decodeKeyset, encodeKeyset } from '../discover/people';
import { PG_POOL, REDIS } from '../infra/tokens';
import { SafetyService } from '../match/safety.service';
import { FeaturesService } from '../profiles/features.service';
import { processImage } from '../profiles/image';
import { MediaService } from '../profiles/media.service';
import { inspectAndSanitizeMp4 } from '../profiles/mp4';
import { ProfileService } from '../profiles/profile.service';
import { StorageService } from '../profiles/storage.service';
import { RealtimePublisher } from './realtime';
import { MessagingConfigService } from './settings';
import {
  CAN_MESSAGE,
  MESSAGE_COLUMNS,
  type MessageRow,
  conversationOrigin,
  insertMessageIn,
  openConversationIn,
} from './sql';

const VIDEO_MAX_MS = 60_000;
const VOICE_MAX_MS = 120_000;
const FLAG = 'messaging.enabled';

const notFound = () => new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
const cannotMessage = () =>
  Errors.forbidden('CANNOT_MESSAGE', 'You can no longer send messages in this conversation.');

interface MemberRow {
  conversation_id: string;
  user_id: string;
  peer_id: string;
  origin: Conversation['origin'];
  last_seq: string;
  last_read_seq: string;
  last_delivered_seq: string;
  cleared_seq: string;
  unread_count: number;
  archived: boolean;
  muted_until: Date | null;
  last_message_at: Date | null;
  peer_read_seq: string;
  peer_delivered_seq: string;
  receipts: boolean;
  can_message: boolean;
}

const MEMBER_SELECT = (viewer: string) => `
  SELECT cm.conversation_id, cm.user_id, cm.peer_id, c.origin, c.last_seq, cm.last_read_seq,
         cm.last_delivered_seq, cm.cleared_seq, cm.unread_count, cm.archived, cm.muted_until,
         cm.last_message_at, pm.last_read_seq AS peer_read_seq, pm.last_delivered_seq AS peer_delivered_seq,
         (coalesce(ms.read_receipts, true) AND coalesce(ps.read_receipts, true)) AS receipts,
         ${CAN_MESSAGE(viewer, 'cm.peer_id')} AS can_message
    FROM conversation_members cm
    JOIN conversations c ON c.id = cm.conversation_id
    JOIN conversation_members pm ON pm.conversation_id = cm.conversation_id AND pm.user_id = cm.peer_id
    LEFT JOIN messaging_settings ms ON ms.user_id = cm.user_id
    LEFT JOIN messaging_settings ps ON ps.user_id = cm.peer_id`;

/** Blocked pairs never see each other's conversations. */
const NOT_BLOCKED = `NOT EXISTS (SELECT 1 FROM user_blocks b
   WHERE (b.blocker_id = cm.user_id AND b.blocked_id = cm.peer_id)
      OR (b.blocker_id = cm.peer_id AND b.blocked_id = cm.user_id))`;

/**
 * One-to-one messaging. Postgres is the source of truth; every operation
 * re-checks membership and whether the two people may still talk, so blocks
 * and unmatches take effect immediately.
 */
@Injectable()
export class MessagingService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly features: FeaturesService,
    private readonly risk: RiskService,
    private readonly profiles: ProfileService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimePublisher,
    private readonly config: MessagingConfigService,
    private readonly safety: SafetyService,
  ) {}

  /* ------------------------------ conversations ------------------------------ */

  async open(userId: string, peerId: string): Promise<Conversation> {
    await this.features.require(FLAG);
    if (userId === peerId) throw Errors.validation({ userId: 'You cannot message yourself' });
    const origin = await conversationOrigin(this.pool, userId, peerId);
    if (!origin) {
      throw Errors.forbidden(
        'CANNOT_MESSAGE',
        'You can message people you matched with, friends, or people who accepted your message request.',
      );
    }
    const id = await withTransaction(this.pool, (tx) =>
      openConversationIn(tx, userId, peerId, origin),
    );
    await this.realtime.allowMembers(id, [userId, peerId]);
    return this.get(userId, id);
  }

  async list(userId: string, q: ConversationListQuery): Promise<ConversationPage> {
    await this.features.require(FLAG);
    const cursor = decodeKeyset(q.cursor);
    const params: unknown[] = [userId, q.limit + 1];
    let where = `cm.user_id = $1 AND NOT cm.hidden AND ${NOT_BLOCKED}`;
    if (q.q) {
      params.push(`%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      const p = `$${params.length}`;
      where += ` AND (EXISTS (SELECT 1 FROM profiles pp WHERE pp.user_id = cm.peer_id AND pp.display_name ILIKE ${p})
                      OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = cm.conversation_id
                                   AND m.seq > cm.cleared_seq AND m.deleted_at IS NULL AND m.body ILIKE ${p}))`;
    } else {
      params.push(q.archived);
      where += ` AND cm.archived = $${params.length}`;
    }
    if (cursor) {
      params.push(cursor.k, cursor.id);
      where += ` AND (cm.last_message_at, cm.conversation_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    const { rows } = await this.pool.query<MemberRow>(
      `${MEMBER_SELECT('$1::uuid')} WHERE ${where}
        ORDER BY cm.last_message_at DESC, cm.conversation_id DESC LIMIT $2`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: await this.toConversations(userId, page),
      nextCursor:
        rows.length > q.limit && last
          ? encodeKeyset({
              k: (last.last_message_at ?? new Date(0)).toISOString(),
              id: last.conversation_id,
            })
          : null,
    };
  }

  async get(userId: string, conversationId: string): Promise<Conversation> {
    await this.features.require(FLAG);
    const row = await this.member(userId, conversationId);
    const [conversation] = await this.toConversations(userId, [row]);
    return conversation!;
  }

  async unreadTotal(userId: string): Promise<{ conversations: number; messages: number }> {
    await this.features.require(FLAG);
    const { rows } = await this.pool.query<{ conversations: string; messages: string }>(
      `SELECT count(*) FILTER (WHERE cm.unread_count > 0) AS conversations,
              coalesce(sum(cm.unread_count), 0) AS messages
         FROM conversation_members cm
        WHERE cm.user_id = $1 AND NOT cm.hidden AND NOT cm.archived AND ${NOT_BLOCKED}`,
      [userId],
    );
    return {
      conversations: Number(rows[0]?.conversations ?? 0),
      messages: Number(rows[0]?.messages ?? 0),
    };
  }

  async updateSettings(
    userId: string,
    conversationId: string,
    input: ConversationSettingsInput,
  ): Promise<Conversation> {
    await this.member(userId, conversationId);
    const muted =
      input.muteMinutes === undefined
        ? undefined
        : input.muteMinutes === 0
          ? null
          : input.muteMinutes === -1
            ? '9999-12-31T00:00:00Z'
            : new Date(Date.now() + input.muteMinutes * 60_000).toISOString();
    await this.pool.query(
      `UPDATE conversation_members
          SET archived = coalesce($3, archived),
              muted_until = CASE WHEN $4 THEN $5::timestamptz ELSE muted_until END
        WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId, input.archived ?? null, muted !== undefined, muted ?? null],
    );
    return this.get(userId, conversationId);
  }

  /** "Delete for me": hides the history up to now; new messages bring the chat back. */
  async clear(userId: string, conversationId: string): Promise<void> {
    await this.member(userId, conversationId);
    await this.pool.query(
      `UPDATE conversation_members cm
          SET cleared_seq = c.last_seq, last_read_seq = c.last_seq, unread_count = 0,
              hidden = true, archived = false
         FROM conversations c
        WHERE c.id = cm.conversation_id AND cm.conversation_id = $1 AND cm.user_id = $2`,
      [conversationId, userId],
    );
  }

  async setMessagingSettings(userId: string, readReceipts: boolean) {
    await this.pool.query(
      `INSERT INTO messaging_settings (user_id, read_receipts) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET read_receipts = EXCLUDED.read_receipts, updated_at = now()`,
      [userId, readReceipts],
    );
    return { readReceipts };
  }

  async messagingSettings(userId: string): Promise<{ readReceipts: boolean }> {
    const { rows } = await this.pool.query<{ read_receipts: boolean }>(
      'SELECT read_receipts FROM messaging_settings WHERE user_id = $1',
      [userId],
    );
    return { readReceipts: rows[0]?.read_receipts ?? true };
  }

  /* -------------------------------- messages -------------------------------- */

  async messages(
    userId: string,
    conversationId: string,
    q: MessageListQuery,
  ): Promise<MessagePage> {
    await this.features.require(FLAG);
    const member = await this.member(userId, conversationId);
    const cleared = Number(member.cleared_seq);
    const forward = q.after !== undefined;
    const params: unknown[] = [conversationId, Math.max(cleared, q.after ?? 0), q.limit + 1];
    let range = 'm.seq > $2';
    if (q.before !== undefined) {
      params.push(q.before);
      range += ` AND m.seq < $4`;
    }
    const { rows } = await this.pool.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages m
        WHERE m.conversation_id = $1 AND ${range}
        ORDER BY m.seq ${forward ? 'ASC' : 'DESC'} LIMIT $3`,
      params,
    );
    const more = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const items = await this.toMessages(userId, page);
    // Always oldest first for the client.
    if (!forward) items.reverse();
    const oldest = items[0];
    return {
      items,
      nextBefore: !forward && more && oldest ? oldest.seq : null,
      hasMore: forward && more,
    };
  }

  async send(
    userId: string,
    conversationId: string,
    input: SendMessageInput,
  ): Promise<ChatMessage> {
    await this.features.require(FLAG);
    const replay = await this.replay(userId, input.clientId);
    if (replay) return replay;

    const member = await this.member(userId, conversationId);
    if (!member.can_message) throw cannotMessage();
    const config = await this.config.get();
    await this.risk.enforce(`msg:min:${userId}`, config.perMinute, 60, 'MESSAGE_RATE_LIMITED');
    await this.risk.enforce(`msg:day:${userId}`, config.perDay, 86_400, 'MESSAGE_RATE_LIMITED');
    if (input.body)
      await this.checkDuplicate(userId, conversationId, input.body, config.duplicateLimit);

    if (input.replyToId) {
      const reply = await this.pool.query(
        'SELECT 1 FROM messages WHERE id = $1 AND conversation_id = $2 AND seq > $3',
        [input.replyToId, conversationId, member.cleared_seq],
      );
      if (reply.rowCount === 0) throw Errors.validation({ replyToId: 'Message not found' });
    }

    const media = input.mediaUploadId
      ? await this.storeMedia(userId, conversationId, input.kind, input.mediaUploadId)
      : null;

    let row: MessageRow | null;
    try {
      row = await withTransaction(this.pool, async (tx) => {
        const key = await tx.query(
          `INSERT INTO message_send_keys (sender_id, client_id, message_id, conversation_id)
           VALUES ($1, $2, gen_random_uuid(), $3) ON CONFLICT DO NOTHING`,
          [userId, input.clientId, conversationId],
        );
        if (key.rowCount === 0) return null; // a concurrent retry won
        // Re-check inside the transaction so a block that just happened wins.
        const allowed = await tx.query<{ ok: boolean }>(
          `SELECT ${CAN_MESSAGE('$1::uuid', '$2::uuid')} AS ok`,
          [userId, member.peer_id],
        );
        if (!allowed.rows[0]?.ok) throw cannotMessage();
        const message = await insertMessageIn(tx, {
          conversationId,
          senderId: userId,
          kind: input.kind,
          body: input.body ?? null,
          sticker: input.sticker ?? null,
          replyToId: input.replyToId ?? null,
          media,
        });
        await tx.query(
          'UPDATE message_send_keys SET message_id = $3 WHERE sender_id = $1 AND client_id = $2',
          [userId, input.clientId, message.id],
        );
        await insertOutboxEvent(tx, {
          aggregateType: 'message',
          aggregateId: message.id,
          eventType: 'message.created',
          payload: {
            messageId: message.id,
            conversationId,
            senderId: userId,
            recipientId: member.peer_id,
            kind: input.kind,
          },
        });
        if (media) {
          await insertOutboxEvent(tx, {
            aggregateType: 'message_media',
            aggregateId: message.id,
            eventType: 'media.moderation.requested',
            payload: { mediaType: 'message_media', id: message.id, userId, conversationId },
          });
        }
        return message;
      });
    } catch (err) {
      if (media) await this.storage.delete([media.key]);
      throw err;
    }
    if (!row) {
      if (media) await this.storage.delete([media.key]);
      const again = await this.replay(userId, input.clientId);
      if (again) return again;
      throw Errors.conflict('MESSAGE_IN_FLIGHT', 'This message is still being sent.');
    }

    await this.realtime.allowMembers(conversationId, [userId, member.peer_id]);
    await this.broadcast('message.new', row, [userId, member.peer_id]);
    const [mine] = await this.toMessages(userId, [row]);
    return mine!;
  }

  /** Unsend: removes the content for everyone and keeps a "message deleted" marker. */
  async unsend(userId: string, messageId: string): Promise<void> {
    const row = await this.messageFor(userId, messageId);
    if (row.sender_id !== userId) {
      throw Errors.forbidden('NOT_YOUR_MESSAGE', 'You can only delete your own messages.');
    }
    if (row.deleted_at) return;
    const { rows } = await this.pool.query<MessageRow>(
      `UPDATE messages m SET deleted_at = now(), body = NULL, sticker = NULL, media_key = NULL
        WHERE m.id = $1 RETURNING ${MESSAGE_COLUMNS}`,
      [row.id],
    );
    if (row.media_key) {
      await this.pool.query('INSERT INTO storage_deletions (object_key) VALUES ($1)', [
        row.media_key,
      ]);
    }
    await this.pool.query('DELETE FROM message_reactions WHERE message_id = $1', [row.id]);
    const peers = await this.memberIds(row.conversation_id);
    await this.broadcast('message.updated', rows[0]!, peers);
  }

  async react(userId: string, messageId: string, emoji: string | null): Promise<ChatMessage> {
    const row = await this.messageFor(userId, messageId);
    if (row.deleted_at) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    const member = await this.member(userId, row.conversation_id);
    if (!member.can_message) throw cannotMessage();
    if (emoji) {
      await this.pool.query(
        `INSERT INTO message_reactions (message_id, conversation_id, user_id, emoji) VALUES ($1, $2, $3, $4)
         ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now()`,
        [row.id, row.conversation_id, userId, emoji],
      );
    } else {
      await this.pool.query(
        'DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2',
        [row.id, userId],
      );
    }
    await this.broadcast('message.updated', row, [userId, member.peer_id]);
    const [mine] = await this.toMessages(userId, [row]);
    return mine!;
  }

  /** Delivery and read cursors. Read receipts are only shared when both people allow them. */
  async receipts(userId: string, conversationId: string, input: ReceiptsInput) {
    const member = await this.member(userId, conversationId);
    const lastSeq = Number(member.last_seq);
    const read = input.readSeq !== undefined ? Math.min(input.readSeq, lastSeq) : null;
    const delivered = Math.min(Math.max(input.deliveredSeq ?? 0, read ?? 0), lastSeq);
    const { rows } = await this.pool.query<{ last_read_seq: string; last_delivered_seq: string }>(
      `UPDATE conversation_members cm
          SET last_delivered_seq = greatest(cm.last_delivered_seq, $3),
              last_read_seq = greatest(cm.last_read_seq, coalesce($4, cm.last_read_seq)),
              unread_count = CASE WHEN $4::bigint IS NULL THEN cm.unread_count ELSE (
                SELECT count(*)::int FROM messages m
                 WHERE m.conversation_id = cm.conversation_id AND m.seq > greatest(cm.last_read_seq, $4)
                   AND m.seq > cm.cleared_seq AND m.sender_id IS DISTINCT FROM cm.user_id
                   AND m.deleted_at IS NULL) END
        WHERE cm.conversation_id = $1 AND cm.user_id = $2
        RETURNING cm.last_read_seq, cm.last_delivered_seq`,
      [conversationId, userId, delivered, read],
    );
    const r = rows[0]!;
    await this.realtime.publish(member.peer_id, {
      type: 'receipt',
      data: {
        conversationId,
        userId,
        deliveredSeq: Number(r.last_delivered_seq),
        readSeq: member.receipts ? Number(r.last_read_seq) : null,
      },
    });
    return { deliveredSeq: Number(r.last_delivered_seq), readSeq: Number(r.last_read_seq) };
  }

  async report(userId: string, messageId: string, input: ReportMessageInput) {
    const row = await this.messageFor(userId, messageId);
    if (!row.sender_id || row.sender_id === userId) {
      throw Errors.validation({ messageId: 'You can only report messages from other people' });
    }
    await this.risk.enforce(`report:${userId}`, 20, 86_400, 'REPORT_RATE_LIMITED');
    let reportId: string;
    try {
      const { rows } = await this.pool.query<{ id: string }>(
        `INSERT INTO user_reports (reporter_id, reported_id, reason, details, context, message_id, evidence)
         VALUES ($1, $2, $3, $4, 'message', $5, $6) RETURNING id`,
        [userId, row.sender_id, input.reason, input.details || null, row.id, row.body],
      );
      reportId = rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('ALREADY_REPORTED', 'You already reported this message.');
      }
      throw err;
    }
    if (input.alsoBlock) await this.safety.block(userId, row.sender_id);
    return { reportId };
  }

  /* ------------------------------ push tokens ------------------------------ */

  async registerPushToken(userId: string, input: PushTokenInput): Promise<void> {
    // A device belongs to whoever signed in last on it.
    await this.pool.query(
      `INSERT INTO push_tokens (token, user_id, platform) VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
                                         last_seen_at = now()`,
      [input.token, userId, input.platform],
    );
    await this.pool.query(
      `DELETE FROM push_tokens WHERE user_id = $1 AND token NOT IN (
         SELECT token FROM push_tokens WHERE user_id = $1 ORDER BY last_seen_at DESC LIMIT 10)`,
      [userId],
    );
  }

  async removePushToken(userId: string, token: string): Promise<void> {
    await this.pool.query('DELETE FROM push_tokens WHERE token = $1 AND user_id = $2', [
      token,
      userId,
    ]);
  }

  /* -------------------------------- helpers -------------------------------- */

  private async member(userId: string, conversationId: string): Promise<MemberRow> {
    const { rows } = await this.pool.query<MemberRow>(
      `${MEMBER_SELECT('$1::uuid')} WHERE cm.user_id = $1 AND cm.conversation_id = $2 AND ${NOT_BLOCKED}`,
      [userId, conversationId],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private async memberIds(conversationId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      'SELECT user_id FROM conversation_members WHERE conversation_id = $1',
      [conversationId],
    );
    return rows.map((r) => r.user_id);
  }

  /** A message the user can see (member of its conversation, not cleared). */
  private async messageFor(userId: string, messageId: string): Promise<MessageRow> {
    const { rows } = await this.pool.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $2
        WHERE m.id = $1 AND m.seq > cm.cleared_seq AND ${NOT_BLOCKED}`,
      [messageId, userId],
    );
    if (!rows[0]) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    return rows[0];
  }

  private async replay(userId: string, clientId: string): Promise<ChatMessage | null> {
    const { rows } = await this.pool.query<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM message_send_keys k
         JOIN messages m ON m.id = k.message_id
        WHERE k.sender_id = $1 AND k.client_id = $2`,
      [userId, clientId],
    );
    if (!rows[0]) return null;
    const [message] = await this.toMessages(userId, rows);
    return message ?? null;
  }

  /**
   * Anti-spam: the same text sent to many different people within an hour is
   * refused. Only a hash of the text is kept, never the text itself.
   */
  private async checkDuplicate(
    userId: string,
    conversationId: string,
    body: string,
    limit: number,
  ) {
    const normalized = body.toLowerCase().replace(/\s+/g, ' ').trim();
    if (normalized.length < 12) return;
    const digest = createHash('sha256').update(normalized).digest('hex').slice(0, 32);
    const key = `msg:dup:${userId}:${digest}`;
    const [, , count] = (await this.redis
      .multi()
      .sadd(key, conversationId)
      .expire(key, 3600)
      .scard(key)
      .exec()) as [unknown, unknown, [Error | null, number]];
    if ((count?.[1] ?? 0) > limit) {
      throw Errors.tooMany(
        'SPAM_SUSPECTED',
        'This message was sent to too many people. Please write to each person individually.',
        3600,
      );
    }
  }

  private async storeMedia(
    userId: string,
    conversationId: string,
    kind: SendMessageInput['kind'],
    uploadId: string,
  ) {
    const uploadKind = kind === 'photo' ? 'photo' : kind === 'video' ? 'video' : 'voice';
    const upload = await this.media.consume(userId, uploadId, [uploadKind]);
    const id = randomUUID();
    try {
      if (uploadKind === 'photo') {
        const processed = await processImage(upload.body);
        const key = `chat/${conversationId}/${id}.jpg`;
        await this.storage.put(key, processed.full, 'image/jpeg');
        await this.media.discard(upload.id, upload.objectKey, 'consumed');
        return { key, width: processed.width, height: processed.height, durationMs: null };
      }
      const result = inspectAndSanitizeMp4(upload.body);
      const max = uploadKind === 'video' ? VIDEO_MAX_MS : VOICE_MAX_MS;
      if (result.durationMs > max + 500) {
        throw new AppError(
          422,
          uploadKind === 'video' ? 'VIDEO_TOO_LONG' : 'VOICE_TOO_LONG',
          uploadKind === 'video'
            ? 'Videos can be up to 60 seconds.'
            : 'Voice notes can be up to 2 minutes.',
        );
      }
      if (result.durationMs < 300)
        throw new AppError(422, 'MEDIA_TOO_SHORT', 'This recording is too short.');
      const ext =
        uploadKind === 'voice' ? 'm4a' : upload.contentType === 'video/quicktime' ? 'mov' : 'mp4';
      const key = `chat/${conversationId}/${id}.${ext}`;
      await this.storage.put(key, result.sanitized, upload.contentType);
      await this.media.discard(upload.id, upload.objectKey, 'consumed');
      return { key, width: null, height: null, durationMs: Math.min(result.durationMs, max) };
    } catch (err) {
      await this.media.discard(upload.id, upload.objectKey);
      throw err;
    }
  }

  private async broadcast(
    type: 'message.new' | 'message.updated',
    row: MessageRow,
    userIds: string[],
  ) {
    for (const id of new Set(userIds)) {
      const [message] = await this.toMessages(id, [row]);
      if (message) await this.realtime.publish(id, { type, data: message });
    }
  }

  private async toMessages(viewerId: string, rows: MessageRow[]): Promise<ChatMessage[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const replyIds = [...new Set(rows.flatMap((r) => (r.reply_to_id ? [r.reply_to_id] : [])))];
    const [reactions, replies] = await Promise.all([
      this.pool.query<{ message_id: string; user_id: string; emoji: string }>(
        `SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id = ANY($1::uuid[])
          ORDER BY created_at`,
        [ids],
      ),
      replyIds.length
        ? this.pool.query<MessageRow>(
            `SELECT ${MESSAGE_COLUMNS} FROM messages m WHERE m.id = ANY($1::uuid[])`,
            [replyIds],
          )
        : Promise.resolve({ rows: [] as MessageRow[] }),
    ]);
    const replyMap = new Map(replies.rows.map((r) => [r.id, r]));
    return Promise.all(
      rows.map(async (r) => {
        const mine = r.sender_id === viewerId;
        const deleted = r.deleted_at !== null;
        const visibleMedia =
          !deleted && r.media_key && (mine || r.moderation_status === 'approved');
        const reply = r.reply_to_id ? replyMap.get(r.reply_to_id) : undefined;
        return {
          id: r.id,
          conversationId: r.conversation_id,
          seq: Number(r.seq),
          senderId: r.sender_id,
          kind: r.kind,
          body: deleted ? null : r.body,
          sticker: deleted ? null : r.sticker,
          media:
            r.kind === 'photo' || r.kind === 'video' || r.kind === 'voice'
              ? deleted
                ? null
                : {
                    url: visibleMedia ? await this.storage.signDownload(r.media_key!) : null,
                    width: r.media_width,
                    height: r.media_height,
                    durationMs: r.media_duration_ms,
                    status: r.moderation_status,
                  }
              : null,
          replyTo: reply
            ? {
                id: reply.id,
                senderId: reply.sender_id,
                kind: reply.kind,
                preview: reply.deleted_at ? null : (reply.body?.slice(0, 120) ?? null),
              }
            : null,
          reactions: reactions.rows
            .filter((x) => x.message_id === r.id)
            .map((x) => ({ emoji: x.emoji, userId: x.user_id })),
          mine,
          deleted,
          createdAt: r.created_at.toISOString(),
        } satisfies ChatMessage;
      }),
    );
  }

  private async toConversations(viewerId: string, rows: MemberRow[]): Promise<Conversation[]> {
    if (rows.length === 0) return [];
    const peerIds = [...new Set(rows.map((r) => r.peer_id))];
    const [visible, names, lasts] = await Promise.all([
      this.profiles.getManyPublic(viewerId, peerIds),
      this.pool.query<{ user_id: string; display_name: string | null; verified: boolean }>(
        `SELECT p.user_id, p.display_name, p.is_verified AS verified
           FROM profiles p WHERE p.user_id = ANY($1::uuid[])`,
        [peerIds],
      ),
      this.pool.query<MessageRow & { member_cleared: string }>(
        `SELECT ${MESSAGE_COLUMNS} FROM conversation_members cm
           JOIN conversations c ON c.id = cm.conversation_id
           JOIN LATERAL (SELECT * FROM messages m WHERE m.conversation_id = c.id AND m.seq = c.last_seq
                           AND m.seq > cm.cleared_seq) m ON true
          WHERE cm.user_id = $1 AND cm.conversation_id = ANY($2::uuid[])`,
        [viewerId, rows.map((r) => r.conversation_id)],
      ),
    ]);
    const profileMap = new Map(visible.map((p) => [p.userId, p]));
    const nameMap = new Map(names.rows.map((n) => [n.user_id, n]));
    const lastMap = new Map(lasts.rows.map((m) => [m.conversation_id, m]));
    return rows.map((r) => {
      const p = profileMap.get(r.peer_id);
      const n = nameMap.get(r.peer_id);
      const peer: ConversationPeer = p
        ? {
            userId: p.userId,
            displayName: p.displayName,
            verified: p.verified,
            photoUrl: p.photos[0]?.thumbUrl ?? null,
            activity: p.activity,
            available: true,
          }
        : {
            userId: r.peer_id,
            displayName: n?.display_name ?? 'Minglo member',
            verified: false,
            photoUrl: null,
            activity: null,
            available: false,
          };
      const last = lastMap.get(r.conversation_id);
      return {
        id: r.conversation_id,
        peer,
        origin: r.origin,
        lastMessage: last
          ? {
              seq: Number(last.seq),
              kind: last.kind,
              preview: last.deleted_at ? null : (last.body?.slice(0, 120) ?? null),
              senderId: last.sender_id,
              createdAt: last.created_at.toISOString(),
            }
          : null,
        lastSeq: Number(r.last_seq),
        unreadCount: r.unread_count,
        archived: r.archived,
        mutedUntil:
          r.muted_until && r.muted_until.getTime() > Date.now()
            ? r.muted_until.toISOString()
            : null,
        peerReadSeq: r.receipts ? Number(r.peer_read_seq) : null,
        peerDeliveredSeq: Number(r.peer_delivered_seq),
        canMessage: r.can_message,
      };
    });
  }
}
