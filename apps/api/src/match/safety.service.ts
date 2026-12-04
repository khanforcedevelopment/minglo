import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { BlockedUser } from '@minglo/types';
import type { ReportUserInput } from '@minglo/validation';
import type { Redis } from 'ioredis';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { RiskService } from '../auth/risk.service';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { callFrames, endCallsBetweenIn } from '../calls/sql';
import { dropFromLiveBetween } from '../live/sql';
import { conversationMembersKey, userChannel } from '../messaging/sql';

/**
 * Blocking and reporting. A block is mutual in effect: neither person sees the
 * other anywhere, and any match, follow, friendship or request between them ends. Reports go to the moderation
 * queue (admin review in Phase 13).
 */
@Injectable()
export class SafetyService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly risk: RiskService,
  ) {}

  async block(userId: string, targetId: string): Promise<void> {
    if (userId === targetId) throw Errors.validation({ userId: 'You cannot block yourself' });
    const calls = await withTransaction(this.pool, async (tx) => {
      await this.blockIn(tx, userId, targetId);
      // A live or ringing call between them ends now; both apps leave the channel.
      return endCallsBetweenIn(tx, userId, targetId, 'blocked');
    });
    await this.endConversation(userId, targetId);
    await this.publishCalls(calls);
    await this.leaveLive(userId, targetId);
  }

  /** Whoever is watching or on screen in the other's live stream is taken out. */
  private async leaveLive(a: string, b: string) {
    try {
      await dropFromLiveBetween(this.pool, this.redis, a, b);
    } catch {
      // Best effort: joining, commenting and token renewal re-check the block anyway.
    }
  }

  private async publishCalls(calls: Awaited<ReturnType<typeof endCallsBetweenIn>>) {
    try {
      for (const call of calls) {
        for (const f of callFrames(call, 0)) await this.redis.publish(f.channel, f.frame);
      }
    } catch {
      // Best effort: token renewal and accept re-check the block anyway.
    }
  }

  /**
   * Messaging re-checks blocks on every request; this also stops typing
   * signals at the realtime gateway and tells both devices to refresh.
   */
  private async endConversation(userId: string, targetId: string): Promise<void> {
    const [a, b] = [userId, targetId].sort();
    const { rows } = await this.pool.query<{ id: string }>(
      'SELECT id FROM conversations WHERE user_a = $1 AND user_b = $2',
      [a, b],
    );
    const id = rows[0]?.id;
    if (!id) return;
    try {
      await this.redis.del(conversationMembersKey(id));
      const frame = JSON.stringify({ type: 'conversation.updated', data: { conversationId: id } });
      await this.redis.publish(userChannel(userId), frame);
      await this.redis.publish(userChannel(targetId), frame);
    } catch {
      // Best effort: the database check already refuses further messages.
    }
  }

  async unblock(userId: string, targetId: string): Promise<void> {
    await this.pool.query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [
      userId,
      targetId,
    ]);
  }

  async listBlocked(userId: string): Promise<BlockedUser[]> {
    const { rows } = await this.pool.query<{
      blocked_id: string;
      display_name: string | null;
      created_at: Date;
    }>(
      `SELECT b.blocked_id, p.display_name, b.created_at
         FROM user_blocks b LEFT JOIN profiles p ON p.user_id = b.blocked_id
        WHERE b.blocker_id = $1 ORDER BY b.created_at DESC LIMIT 500`,
      [userId],
    );
    return rows.map((r) => ({
      userId: r.blocked_id,
      displayName: r.display_name ?? '—',
      blockedAt: r.created_at.toISOString(),
    }));
  }

  async report(userId: string, input: ReportUserInput): Promise<{ reportId: string }> {
    if (userId === input.userId) throw Errors.validation({ userId: 'You cannot report yourself' });
    await this.risk.enforce(`report:${userId}`, 20, 86_400, 'REPORT_RATE_LIMITED');
    const result = await withTransaction(this.pool, async (tx) => {
      const exists = await tx.query('SELECT 1 FROM users WHERE id = $1', [input.userId]);
      if (exists.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO user_reports (reporter_id, reported_id, reason, details, context)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [userId, input.userId, input.reason, input.details || null, input.context],
      );
      const reportId = rows[0]!.id;
      await insertOutboxEvent(tx, {
        aggregateType: 'user_report',
        aggregateId: reportId,
        eventType: 'user.reported',
        payload: { reportId, reportedId: input.userId, reason: input.reason },
      });
      let calls: Awaited<ReturnType<typeof endCallsBetweenIn>> = [];
      if (input.alsoBlock) {
        await this.blockIn(tx, userId, input.userId);
        calls = await endCallsBetweenIn(tx, userId, input.userId, 'blocked');
      }
      return { reportId, calls };
    });
    if (input.alsoBlock) {
      await this.endConversation(userId, input.userId);
      await this.publishCalls(result.calls);
      await this.leaveLive(userId, input.userId);
    }
    return { reportId: result.reportId };
  }

  private async blockIn(tx: Queryable, userId: string, targetId: string): Promise<void> {
    const exists = await tx.query('SELECT 1 FROM users WHERE id = $1', [targetId]);
    if (exists.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    await tx.query(
      `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, targetId],
    );
    const [a, b] = [userId, targetId].sort();
    await tx.query(
      `UPDATE matches SET unmatched_at = now(), unmatched_by = $3
        WHERE user_a = $1 AND user_b = $2 AND unmatched_at IS NULL`,
      [a, b, userId],
    );
    // End every Discover connection between the two.
    await tx.query(
      `DELETE FROM user_follows
        WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)`,
      [userId, targetId],
    );
    await tx.query(
      `DELETE FROM user_favourites
        WHERE (user_id = $1 AND target_id = $2) OR (user_id = $2 AND target_id = $1)`,
      [userId, targetId],
    );
    await tx.query('DELETE FROM friendships WHERE user_a = $1 AND user_b = $2', [a, b]);
    await tx.query(
      `DELETE FROM profile_visits
        WHERE (visitor_id = $1 AND visited_id = $2) OR (visitor_id = $2 AND visited_id = $1)`,
      [userId, targetId],
    );
    for (const table of ['friend_requests', 'message_requests']) {
      await tx.query(
        `UPDATE ${table} SET status = 'cancelled', responded_at = now()
          WHERE status IN ('pending', 'accepted')
            AND ((sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1))`,
        [userId, targetId],
      );
    }
  }
}
