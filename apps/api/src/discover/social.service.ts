import { Inject, Injectable } from '@nestjs/common';
import { type Pool, type PoolClient, withTransaction } from '@minglo/database';
import { containsContactInfo } from '@minglo/security';
import type {
  FriendRequestItem,
  MessageRequestItem,
  PeoplePage,
  Relationship,
  RequestStatus,
} from '@minglo/types';
import type { MessageRequestInput } from '@minglo/validation';
import { insertOutboxEvent } from '../auth/db';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { insertMessageIn, openConversationIn } from '../messaging/sql';
import { FeaturesService } from '../profiles/features.service';
import { ProfileService } from '../profiles/profile.service';
import { decodeKeyset, encodeKeyset, toPerson, utcDay } from './people';

/** After a decline the sender has to wait this long before asking again. */
const DECLINE_COOLDOWN_DAYS = 30;

type Box = 'incoming' | 'outgoing';
type PeopleList = 'following' | 'followers' | 'favourites' | 'friends';

const LISTS: Record<PeopleList, string> = {
  following: `SELECT followee_id AS other, created_at FROM user_follows WHERE follower_id = $1`,
  followers: `SELECT follower_id AS other, created_at FROM user_follows WHERE followee_id = $1`,
  favourites: `SELECT target_id AS other, created_at FROM user_favourites WHERE user_id = $1`,
  friends: `SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS other, created_at
              FROM friendships WHERE user_a = $1 OR user_b = $1`,
};

const unavailable = () =>
  new AppError(404, 'PROFILE_UNAVAILABLE', 'This profile is not available.');

/**
 * Discover connections: follows, private favourites, friend requests and
 * friendships, and message requests. A message request is the only way to
 * reach someone you have not matched with, and nothing more can be sent until
 * the recipient accepts (conversations arrive with messaging in Phase 7).
 */
@Injectable()
export class SocialService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: MatchSettingsService,
    private readonly profiles: ProfileService,
    private readonly features: FeaturesService,
  ) {}

  /* ------------------------- follows and favourites ------------------------ */

  async follow(userId: string, targetId: string): Promise<void> {
    await this.ready(userId, targetId);
    const { rowCount } = await this.pool.query(
      `INSERT INTO user_follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, targetId],
    );
    if (rowCount) {
      await insertOutboxEvent(this.pool, {
        aggregateType: 'user',
        aggregateId: targetId,
        eventType: 'user.followed',
        payload: { followerId: userId, followeeId: targetId },
      });
    }
  }

  async unfollow(userId: string, targetId: string): Promise<void> {
    await this.pool.query('DELETE FROM user_follows WHERE follower_id = $1 AND followee_id = $2', [
      userId,
      targetId,
    ]);
  }

  async favourite(userId: string, targetId: string): Promise<void> {
    await this.ready(userId, targetId);
    await this.pool.query(
      `INSERT INTO user_favourites (user_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, targetId],
    );
  }

  async unfavourite(userId: string, targetId: string): Promise<void> {
    await this.pool.query('DELETE FROM user_favourites WHERE user_id = $1 AND target_id = $2', [
      userId,
      targetId,
    ]);
  }

  async people(
    userId: string,
    list: PeopleList,
    query: { cursor?: string; limit: number },
  ): Promise<PeoplePage> {
    await this.features.require('discover.enabled');
    const cursor = decodeKeyset(query.cursor);
    const params: unknown[] = [userId];
    let after = '';
    if (cursor) {
      if (typeof cursor.k !== 'string' || cursor.s !== list) {
        throw Errors.validation({ cursor: 'Invalid cursor' });
      }
      params.push(cursor.k, cursor.id);
      after = 'WHERE (x.created_at, x.other) < ($2::timestamptz, $3::uuid)';
    }
    params.push(query.limit + 1);
    const { rows } = await this.pool.query<{ other: string; created_at: Date }>(
      `SELECT x.other, x.created_at FROM (${LISTS[list]}) x ${after}
        ORDER BY x.created_at DESC, x.other DESC LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, query.limit);
    const at = new Map(page.map((r) => [r.other, r.created_at]));
    const profiles = await this.profiles.getManyPublic(
      userId,
      page.map((r) => r.other),
    );
    const last = page[page.length - 1];
    return {
      items: profiles.map((p) => toPerson(p, at.get(p.userId)!)),
      nextCursor:
        rows.length > query.limit && last
          ? encodeKeyset({ k: last.created_at.toISOString(), id: last.other, s: list })
          : null,
    };
  }

  /* ----------------------------- friend requests --------------------------- */

  async sendFriendRequest(
    userId: string,
    targetId: string,
  ): Promise<{ status: 'pending' | 'accepted'; requestId: string }> {
    await this.ready(userId, targetId);
    const settings = await this.settings.settings();
    return withTransaction(this.pool, async (tx) => {
      await this.lockPair(tx, userId, targetId);
      const [a, b] = [userId, targetId].sort();
      const friends = await tx.query(
        'SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2',
        [a, b],
      );
      if (friends.rowCount) throw Errors.conflict('ALREADY_FRIENDS', 'You are already friends.');

      const open = await tx.query<{ id: string; sender_id: string }>(
        `SELECT id, sender_id FROM friend_requests
          WHERE status = 'pending'
            AND ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))`,
        [userId, targetId],
      );
      const existing = open.rows[0];
      if (existing && existing.sender_id === targetId) {
        // They already asked: sending back accepts.
        await this.acceptFriendIn(tx, existing.id, targetId, userId);
        return { status: 'accepted' as const, requestId: existing.id };
      }
      if (existing) return { status: 'pending' as const, requestId: existing.id };

      const target = await tx.query<{ friend_requests: string }>(
        `SELECT coalesce(ds.friend_requests, 'everyone') AS friend_requests
           FROM users u LEFT JOIN discover_settings ds ON ds.user_id = u.id WHERE u.id = $1`,
        [targetId],
      );
      if (target.rows[0]?.friend_requests === 'nobody') {
        throw Errors.forbidden(
          'FRIEND_REQUESTS_OFF',
          'This member is not accepting friend requests.',
        );
      }
      await this.assertNoRecentDecline(tx, 'friend_requests', userId, targetId);
      await this.consume(
        tx,
        userId,
        'friend_requests',
        settings.friendRequestsPerDay,
        'FRIEND_REQUEST_LIMIT_REACHED',
      );
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO friend_requests (sender_id, recipient_id) VALUES ($1, $2) RETURNING id`,
        [userId, targetId],
      );
      const requestId = rows[0]!.id;
      await insertOutboxEvent(tx, {
        aggregateType: 'friend_request',
        aggregateId: requestId,
        eventType: 'friend_request.created',
        payload: { requestId, senderId: userId, recipientId: targetId },
      });
      return { status: 'pending' as const, requestId };
    });
  }

  async respondFriendRequest(
    userId: string,
    requestId: string,
    action: 'accept' | 'decline' | 'cancel',
  ): Promise<void> {
    await this.features.require('discover.enabled');
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ sender_id: string; recipient_id: string }>(
        `SELECT sender_id, recipient_id FROM friend_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`,
        [requestId],
      );
      const r = rows[0];
      const mine = action === 'cancel' ? r?.sender_id === userId : r?.recipient_id === userId;
      if (!r || !mine) throw new AppError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
      if (action === 'accept') {
        await this.lockPair(tx, r.sender_id, r.recipient_id);
        await this.acceptFriendIn(tx, requestId, r.sender_id, r.recipient_id);
      } else {
        await tx.query(
          `UPDATE friend_requests SET status = $2, responded_at = now() WHERE id = $1`,
          [requestId, action === 'decline' ? 'declined' : 'cancelled'],
        );
      }
    });
  }

  async unfriend(userId: string, targetId: string): Promise<void> {
    const [a, b] = [userId, targetId].sort();
    await this.pool.query('DELETE FROM friendships WHERE user_a = $1 AND user_b = $2', [a, b]);
  }

  async friendRequests(userId: string, box: Box): Promise<FriendRequestItem[]> {
    await this.features.require('discover.enabled');
    const { rows } = await this.pool.query<{
      id: string;
      other: string;
      status: RequestStatus;
      created_at: Date;
    }>(
      box === 'incoming'
        ? `SELECT id, sender_id AS other, status, created_at FROM friend_requests
            WHERE recipient_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 100`
        : `SELECT id, recipient_id AS other, status, created_at FROM friend_requests
            WHERE sender_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 100`,
      [userId],
    );
    const people = await this.peopleById(
      userId,
      rows.map((r) => r.other),
    );
    return rows.flatMap((r) => {
      const person = people.get(r.other);
      return person
        ? [
            {
              id: r.id,
              direction: box,
              status: r.status,
              person: toPerson(person, r.created_at),
              createdAt: r.created_at.toISOString(),
            },
          ]
        : [];
    });
  }

  /* ---------------------------- message requests --------------------------- */

  async sendMessageRequest(
    userId: string,
    input: MessageRequestInput,
  ): Promise<{ requestId: string; remaining: number }> {
    const targetId = input.userId;
    await this.ready(userId, targetId);
    if (containsContactInfo(input.body)) {
      throw new AppError(
        422,
        'CONTACT_INFO_NOT_ALLOWED',
        'Please keep contact details out of your first message.',
      );
    }
    const { limits } = await this.settings.limitsOf(this.pool, userId);
    return withTransaction(this.pool, async (tx) => {
      await this.lockPair(tx, userId, targetId);
      const [a, b] = [userId, targetId].sort();
      const matched = await tx.query(
        'SELECT 1 FROM matches WHERE user_a = $1 AND user_b = $2 AND unmatched_at IS NULL',
        [a, b],
      );
      if (matched.rowCount) {
        throw Errors.conflict(
          'ALREADY_MATCHED',
          'You are matched already, so no request is needed.',
        );
      }
      const policy = await tx.query<{ message_requests: string; sender_verified: boolean }>(
        `SELECT coalesce(ds.message_requests, 'everyone') AS message_requests,
                (SELECT is_verified FROM profiles WHERE user_id = $2) AS sender_verified
           FROM users u LEFT JOIN discover_settings ds ON ds.user_id = u.id WHERE u.id = $1`,
        [targetId, userId],
      );
      const p = policy.rows[0];
      if (p?.message_requests === 'nobody') {
        throw Errors.forbidden(
          'MESSAGE_REQUESTS_OFF',
          'This member is not accepting message requests.',
        );
      }
      if (p?.message_requests === 'verified' && !p.sender_verified) {
        throw Errors.forbidden(
          'VERIFIED_ONLY',
          'This member only accepts requests from verified members.',
        );
      }
      const open = await tx.query(
        `SELECT 1 FROM message_requests
          WHERE status IN ('pending', 'accepted')
            AND ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))`,
        [userId, targetId],
      );
      if (open.rowCount) {
        throw Errors.conflict('REQUEST_EXISTS', 'There is already a message request between you.');
      }
      await this.assertNoRecentDecline(tx, 'message_requests', userId, targetId);
      const used = await this.consume(
        tx,
        userId,
        'message_requests',
        limits.dailyMessageRequests,
        'MESSAGE_REQUEST_LIMIT_REACHED',
      );
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO message_requests (sender_id, recipient_id, body) VALUES ($1, $2, $3) RETURNING id`,
        [userId, targetId, input.body],
      );
      const requestId = rows[0]!.id;
      await insertOutboxEvent(tx, {
        aggregateType: 'message_request',
        aggregateId: requestId,
        eventType: 'message_request.created',
        payload: { requestId, senderId: userId, recipientId: targetId },
      });
      return { requestId, remaining: Math.max(0, limits.dailyMessageRequests - used) };
    });
  }

  async respondMessageRequest(
    userId: string,
    requestId: string,
    action: 'accept' | 'decline' | 'cancel',
  ): Promise<void> {
    await this.features.require('discover.enabled');
    const next = { accept: 'accepted', decline: 'declined', cancel: 'cancelled' }[action];
    const who = action === 'cancel' ? 'sender_id' : 'recipient_id';
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ sender_id: string; recipient_id: string; body: string }>(
        `UPDATE message_requests SET status = $3, responded_at = now()
          WHERE id = $1 AND ${who} = $2 AND status = 'pending'
          RETURNING sender_id, recipient_id, body`,
        [requestId, userId, next],
      );
      const r = rows[0];
      if (!r) throw new AppError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
      if (action !== 'accept') return;
      // Accepting opens the conversation, with the request as its first message.
      const conversationId = await openConversationIn(tx, r.sender_id, r.recipient_id, 'request');
      await insertMessageIn(tx, {
        conversationId,
        senderId: r.sender_id,
        kind: 'text',
        body: r.body,
      });
      await tx.query('UPDATE message_requests SET conversation_id = $2 WHERE id = $1', [
        requestId,
        conversationId,
      ]);
      await insertOutboxEvent(tx, {
        aggregateType: 'message_request',
        aggregateId: requestId,
        eventType: 'message_request.accepted',
        payload: {
          requestId,
          senderId: r.sender_id,
          recipientId: r.recipient_id,
          conversationId,
        },
      });
    });
  }

  async messageRequests(userId: string, box: Box): Promise<MessageRequestItem[]> {
    await this.features.require('discover.enabled');
    const { rows } = await this.pool.query<{
      id: string;
      other: string;
      status: RequestStatus;
      body: string;
      created_at: Date;
    }>(
      box === 'incoming'
        ? `SELECT id, sender_id AS other, status, body, created_at FROM message_requests
            WHERE recipient_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 100`
        : `SELECT id, recipient_id AS other, status, body, created_at FROM message_requests
            WHERE sender_id = $1 AND status IN ('pending', 'accepted', 'declined')
            ORDER BY created_at DESC LIMIT 100`,
      [userId],
    );
    const people = await this.peopleById(
      userId,
      rows.map((r) => r.other),
    );
    return rows.flatMap((r) => {
      const person = people.get(r.other);
      return person
        ? [
            {
              id: r.id,
              direction: box,
              status: r.status,
              body: r.body,
              person: toPerson(person, r.created_at),
              createdAt: r.created_at.toISOString(),
            },
          ]
        : [];
    });
  }

  /* ------------------------------ relationship ----------------------------- */

  async relationship(userId: string, targetId: string): Promise<Relationship> {
    await this.ready(userId, targetId);
    const [a, b] = [userId, targetId].sort();
    const { rows } = await this.pool.query<{
      following: boolean;
      follows_you: boolean;
      favourite: boolean;
      friends: boolean;
      fr_id: string | null;
      fr_sender: string | null;
      mr_id: string | null;
      mr_sender: string | null;
      mr_status: RequestStatus | null;
      matched: boolean;
      friend_policy: string;
      message_policy: string;
      me_verified: boolean;
      followers: string;
      following_count: string;
    }>(
      `SELECT
         EXISTS (SELECT 1 FROM user_follows WHERE follower_id = $1 AND followee_id = $2) AS following,
         EXISTS (SELECT 1 FROM user_follows WHERE follower_id = $2 AND followee_id = $1) AS follows_you,
         EXISTS (SELECT 1 FROM user_favourites WHERE user_id = $1 AND target_id = $2) AS favourite,
         EXISTS (SELECT 1 FROM friendships WHERE user_a = $3 AND user_b = $4) AS friends,
         fr.id AS fr_id, fr.sender_id AS fr_sender,
         mr.id AS mr_id, mr.sender_id AS mr_sender, mr.status AS mr_status,
         EXISTS (SELECT 1 FROM matches WHERE user_a = $3 AND user_b = $4 AND unmatched_at IS NULL) AS matched,
         coalesce((SELECT friend_requests FROM discover_settings WHERE user_id = $2), 'everyone') AS friend_policy,
         coalesce((SELECT message_requests FROM discover_settings WHERE user_id = $2), 'everyone') AS message_policy,
         (SELECT is_verified FROM profiles WHERE user_id = $1) AS me_verified,
         (SELECT count(*) FROM user_follows WHERE followee_id = $2) AS followers,
         (SELECT count(*) FROM user_follows WHERE follower_id = $2) AS following_count
       FROM (SELECT 1) one
       LEFT JOIN LATERAL (SELECT id, sender_id FROM friend_requests
                           WHERE status = 'pending'
                             AND ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))
                           LIMIT 1) fr ON true
       LEFT JOIN LATERAL (SELECT id, sender_id, status FROM message_requests
                           WHERE ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))
                             AND status IN ('pending', 'accepted', 'declined')
                           ORDER BY created_at DESC LIMIT 1) mr ON true`,
      [userId, targetId, a, b],
    );
    const r = rows[0]!;
    const friendship: Relationship['friendship'] = r.friends
      ? 'friends'
      : r.fr_id
        ? r.fr_sender === userId
          ? 'outgoing'
          : 'incoming'
        : 'none';
    const openMessage = r.mr_status === 'pending' || r.mr_status === 'accepted';
    return {
      following: r.following,
      followsYou: r.follows_you,
      favourite: r.favourite,
      friendship,
      friendRequestId: r.fr_id,
      messageRequest:
        r.mr_id && r.mr_status
          ? {
              id: r.mr_id,
              direction: r.mr_sender === userId ? 'outgoing' : 'incoming',
              status: r.mr_status,
            }
          : null,
      matched: r.matched,
      canSendFriendRequest: friendship === 'none' && r.friend_policy !== 'nobody',
      canSendMessageRequest:
        !r.matched &&
        !openMessage &&
        r.message_policy !== 'nobody' &&
        (r.message_policy !== 'verified' || r.me_verified),
      followers: Number(r.followers),
      followingCount: Number(r.following_count),
    };
  }

  /* --------------------------------- helpers ------------------------------- */

  /** Discover is on and the target is someone the viewer may see. */
  private async ready(userId: string, targetId: string): Promise<void> {
    await this.features.require('discover.enabled');
    if (userId === targetId) throw Errors.validation({ userId: 'That is you' });
    const [profile] = await this.profiles.getManyPublic(userId, [targetId]);
    if (!profile) throw unavailable();
  }

  private async peopleById(userId: string, ids: string[]) {
    const profiles = await this.profiles.getManyPublic(userId, ids);
    return new Map(profiles.map((p) => [p.userId, p]));
  }

  private async lockPair(tx: PoolClient, a: string, b: string): Promise<void> {
    const key = [a, b].sort().join(':');
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`pair:${key}`]);
  }

  private async acceptFriendIn(
    tx: PoolClient,
    requestId: string,
    senderId: string,
    recipientId: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE friend_requests SET status = 'accepted', responded_at = now() WHERE id = $1`,
      [requestId],
    );
    const [a, b] = [senderId, recipientId].sort();
    await tx.query(
      'INSERT INTO friendships (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [a, b],
    );
    await insertOutboxEvent(tx, {
      aggregateType: 'friend_request',
      aggregateId: requestId,
      eventType: 'friend_request.accepted',
      payload: { requestId, senderId, recipientId },
    });
  }

  private async assertNoRecentDecline(
    tx: PoolClient,
    table: 'friend_requests' | 'message_requests',
    senderId: string,
    recipientId: string,
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM ${table}
        WHERE sender_id = $1 AND recipient_id = $2 AND status = 'declined'
          AND responded_at > now() - make_interval(days => $3)`,
      [senderId, recipientId, DECLINE_COOLDOWN_DAYS],
    );
    if (rowCount) {
      throw Errors.conflict(
        'REQUEST_DECLINED_RECENTLY',
        'This member declined your request recently.',
      );
    }
  }

  /** Counts one action against today's limit; returns the new count. */
  private async consume(
    tx: PoolClient,
    userId: string,
    column: 'message_requests' | 'friend_requests',
    limit: number,
    code: string,
  ): Promise<number> {
    const { rows } = await tx.query<{ used: number }>(
      `INSERT INTO discover_quotas AS q (user_id, day, ${column}) VALUES ($1, $2, 1)
       ON CONFLICT (user_id, day) DO UPDATE SET ${column} = q.${column} + 1
         WHERE q.${column} < $3
       RETURNING q.${column} AS used`,
      [userId, utcDay(), limit],
    );
    if (!rows[0] || rows[0].used > limit) {
      throw new AppError(429, code, 'You have reached today’s limit. It resets at midnight UTC.');
    }
    return rows[0].used;
  }
}
