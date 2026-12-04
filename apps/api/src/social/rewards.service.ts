import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { CheckInResult, RankingEntry, RewardsSummary } from '@minglo/types';
import type { Redis } from 'ioredis';
import type { Queryable } from '../auth/db';
import { AppError } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { FeaturesService } from '../profiles/features.service';
import { StorageService } from '../profiles/storage.service';

const RANKING_CACHE_SECONDS = 300;
const RANKING_SIZE = 50;

const utcDay = (offsetDays = 0) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

/**
 * Optional, flag-controlled extras: daily check-in streaks, achievement badges
 * with non-cash collectible points, and opt-in popularity rankings. Points can
 * never be bought, sold, withdrawn or turned into coins or money.
 */
@Injectable()
export class RewardsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly features: FeaturesService,
    private readonly storage: StorageService,
  ) {}

  /** Awards an achievement once (no-op while achievements are off). Returns true when new. */
  async award(db: Queryable, userId: string, slug: string): Promise<boolean> {
    if (!(await this.features.enabled('social.achievements'))) return false;
    const { rows } = await db.query<{ points: number }>(
      `WITH ins AS (
         INSERT INTO user_achievements (user_id, slug) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING slug)
       SELECT a.points FROM ins JOIN achievements a ON a.slug = ins.slug`,
      [userId, slug],
    );
    const points = rows[0]?.points;
    if (points === undefined) return false;
    if (points > 0) {
      await db.query(`INSERT INTO reward_ledger (user_id, points, reason) VALUES ($1, $2, $3)`, [
        userId,
        points,
        `achievement.${slug}`,
      ]);
    }
    return true;
  }

  async checkIn(userId: string): Promise<CheckInResult> {
    await this.features.require('rewards.dailyCheckIn');
    return withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`checkin:${userId}`]);
      const today = utcDay();
      const done = await tx.query('SELECT 1 FROM daily_check_ins WHERE user_id = $1 AND day = $2', [
        userId,
        today,
      ]);
      if (done.rowCount) {
        throw new AppError(409, 'ALREADY_CHECKED_IN', 'You already checked in today.');
      }
      const prev = await tx.query<{ streak: number }>(
        'SELECT streak FROM daily_check_ins WHERE user_id = $1 AND day = $2',
        [userId, utcDay(-1)],
      );
      const streak = (prev.rows[0]?.streak ?? 0) + 1;
      const pointsAwarded = 5 + 2 * Math.min(streak - 1, 5);
      await tx.query(
        'INSERT INTO daily_check_ins (user_id, day, streak, points) VALUES ($1, $2, $3, $4)',
        [userId, today, streak, pointsAwarded],
      );
      await tx.query(
        `INSERT INTO reward_ledger (user_id, points, reason) VALUES ($1, $2, 'check_in')`,
        [userId, pointsAwarded],
      );
      const newAchievements: string[] = [];
      if (streak >= 7 && (await this.award(tx, userId, 'streak_7')))
        newAchievements.push('streak_7');
      if (streak >= 30 && (await this.award(tx, userId, 'streak_30')))
        newAchievements.push('streak_30');
      const verified = await tx.query('SELECT 1 FROM profiles WHERE user_id = $1 AND is_verified', [
        userId,
      ]);
      if (verified.rowCount && (await this.award(tx, userId, 'verified_member'))) {
        newAchievements.push('verified_member');
      }
      return { streak, pointsAwarded, points: await this.points(tx, userId), newAchievements };
    });
  }

  async summary(userId: string): Promise<RewardsSummary> {
    const [streak, achievements, settings] = await Promise.all([
      this.pool.query<{ day: Date | string; streak: number }>(
        'SELECT day, streak FROM daily_check_ins WHERE user_id = $1 ORDER BY day DESC LIMIT 1',
        [userId],
      ),
      this.pool.query<{ slug: string; points: number; awarded_at: Date | null }>(
        `SELECT a.slug, a.points, ua.awarded_at FROM achievements a
           LEFT JOIN user_achievements ua ON ua.slug = a.slug AND ua.user_id = $1
          ORDER BY a.sort_order`,
        [userId],
      ),
      this.pool.query<{ show_in_rankings: boolean }>(
        'SELECT show_in_rankings FROM social_settings WHERE user_id = $1',
        [userId],
      ),
    ]);
    const last = streak.rows[0];
    const lastDay = last ? new Date(last.day).toISOString().slice(0, 10) : null;
    const alive = lastDay === utcDay() || lastDay === utcDay(-1);
    return {
      points: await this.points(this.pool, userId),
      streak: alive && last ? last.streak : 0,
      checkedInToday: lastDay === utcDay(),
      achievements: achievements.rows.map((a) => ({
        slug: a.slug,
        points: a.points,
        awardedAt: a.awarded_at ? a.awarded_at.toISOString() : null,
      })),
      showInRankings: settings.rows[0]?.show_in_rankings ?? false,
    };
  }

  async updateSettings(
    userId: string,
    showInRankings: boolean,
  ): Promise<{ showInRankings: boolean }> {
    await this.pool.query(
      `INSERT INTO social_settings (user_id, show_in_rankings) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET show_in_rankings = EXCLUDED.show_in_rankings, updated_at = now()`,
      [userId, showInRankings],
    );
    await this.redis.del('social:rankings:v1');
    return { showInRankings };
  }

  /**
   * Weekly popularity among members who opted in: reactions received on
   * their posts in the last 7 days. Cached globally; filtered per viewer.
   */
  async rankings(viewerId: string): Promise<RankingEntry[]> {
    await this.features.require('social.rankings');
    let ids: { id: string; score: number }[];
    const cached = await this.redis.get('social:rankings:v1');
    if (cached) {
      ids = JSON.parse(cached) as { id: string; score: number }[];
    } else {
      const { rows } = await this.pool.query<{ id: string; score: string }>(
        `SELECT p.author_id AS id, count(*) AS score
           FROM post_reactions r JOIN posts p ON p.id = r.post_id
           JOIN social_settings ss ON ss.user_id = p.author_id AND ss.show_in_rankings
          WHERE r.created_at > now() - interval '7 days' AND p.deleted_at IS NULL
            AND r.user_id <> p.author_id
          GROUP BY p.author_id ORDER BY count(*) DESC, p.author_id LIMIT $1`,
        [RANKING_SIZE * 2],
      );
      ids = rows.map((r) => ({ id: r.id, score: Number(r.score) }));
      await this.redis.set('social:rankings:v1', JSON.stringify(ids), 'EX', RANKING_CACHE_SECONDS);
    }
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<{
      user_id: string;
      display_name: string;
      is_verified: boolean;
      thumb_key: string | null;
    }>(
      `SELECT u.id AS user_id, p.display_name, p.is_verified,
              (SELECT ph.thumb_key FROM profile_photos ph WHERE ph.user_id = u.id
                  AND ph.moderation_status = 'approved' ORDER BY ph.position LIMIT 1) AS thumb_key
         FROM users u JOIN profiles p ON p.user_id = u.id JOIN user_preferences pr ON pr.user_id = u.id
         JOIN social_settings ss ON ss.user_id = u.id AND ss.show_in_rankings
        WHERE u.id = ANY($1::uuid[]) AND u.status = 'active' AND u.deleted_at IS NULL
          AND NOT p.is_paused AND NOT pr.incognito
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $2 AND b.blocked_id = u.id)
                              OR (b.blocker_id = u.id AND b.blocked_id = $2))`,
      [ids.map((i) => i.id), viewerId],
    );
    const byId = new Map(rows.map((r) => [r.user_id, r]));
    const out: RankingEntry[] = [];
    for (const i of ids) {
      const r = byId.get(i.id);
      if (!r) continue;
      out.push({
        rank: out.length + 1,
        score: i.score,
        author: {
          userId: r.user_id,
          displayName: r.display_name,
          verified: r.is_verified,
          photoUrl: r.thumb_key ? await this.storage.signDownload(r.thumb_key) : null,
        },
      });
      if (out.length >= RANKING_SIZE) break;
    }
    return out;
  }

  private async points(db: Queryable, userId: string): Promise<number> {
    const { rows } = await db.query<{ total: string | null }>(
      'SELECT sum(points) AS total FROM reward_ledger WHERE user_id = $1',
      [userId],
    );
    return Number(rows[0]?.total ?? 0);
  }
}
