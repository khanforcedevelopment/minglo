import { Inject, Injectable } from '@nestjs/common';
import { type Pool, type PoolClient, withTransaction } from '@minglo/database';
import { calculateAge } from '@minglo/security';
import type {
  CandidatePage,
  Gender,
  LikesReceived,
  MatchCandidate,
  MatchFilters,
  MatchQuota,
  MatchSummary,
  RelationshipGoal,
  SwipeAction,
  SwipeResult,
} from '@minglo/types';
import type { MatchFiltersInput, SwipeInput } from '@minglo/validation';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { FeaturesService } from '../profiles/features.service';
import { ProfileService } from '../profiles/profile.service';
import { StorageService } from '../profiles/storage.service';
import { MatchSettingsService, priorityTiers } from './settings.service';

/** Upper bound on rows considered per page; keeps candidate selection index-bound. */
const POOL_SIZE = 1000;
const ONLINE_WINDOW_MINUTES = 10;
const RECENT_WINDOW_DAYS = 3;
const REWIND_WINDOW_HOURS = 24;

interface ViewerRow {
  gender: Gender;
  date_of_birth: Date;
  country_code: string;
  relationship_goal: RelationshipGoal | null;
  interested_in: 'women' | 'men' | 'everyone';
  age_min: number;
  age_max: number;
  max_distance_km: number;
  has_location: boolean;
}

interface Cursor {
  /** Score of the last item returned. */
  s: number;
  /** User id of the last item (tie breaker). */
  id: string;
  /** Snapshot time so scores stay stable across pages. */
  t: string;
}

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (
      typeof c.s !== 'number' ||
      typeof c.id !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(c.id) ||
      Number.isNaN(Date.parse(c.t))
    ) {
      throw new Error('bad cursor');
    }
    return c;
  } catch {
    throw Errors.validation({ cursor: 'Invalid cursor' });
  }
}

const GENDERS_FOR: Record<ViewerRow['interested_in'], Gender[] | null> = {
  women: ['woman'],
  men: ['man'],
  everyone: null,
};

const utcDay = () => new Date().toISOString().slice(0, 10);
const nextUtcMidnight = () => {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.toISOString();
};

/**
 * Minglo Match: candidate recommendations, swipes, mutual matches, rewind,
 * boosts and quotas. Matches are only created from two real likes, inside one
 * transaction guarded by a per-pair advisory lock and a unique constraint.
 */
@Injectable()
export class MatchService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: MatchSettingsService,
    private readonly profiles: ProfileService,
    private readonly storage: StorageService,
    private readonly features: FeaturesService,
  ) {}

  /* ------------------------------- candidates ------------------------------ */

  async candidates(
    userId: string,
    query: { cursor?: string; limit: number },
  ): Promise<CandidatePage> {
    await this.features.require('match.enabled');
    const cursor = decodeCursor(query.cursor);
    const viewer = await this.viewer(userId);
    const [filters, { limits }, settings] = await Promise.all([
      this.filters(userId),
      this.settings.limitsOf(this.pool, userId),
      this.settings.settings(),
    ]);
    // Advanced filters only apply on plans that include them.
    const f: MatchFilters = limits.advancedFilters ? filters : { ...EMPTY_FILTERS };
    const countries =
      f.countryCodes.length > 0 ? f.countryCodes : viewer.has_location ? [] : [viewer.country_code];
    const snapshot = cursor ? new Date(cursor.t) : new Date();
    const maxMeters = viewer.has_location ? viewer.max_distance_km * 1000 : null;
    const viewerAge = calculateAge(viewer.date_of_birth, snapshot);

    const { rows } = await this.pool.query<{
      user_id: string;
      score: string;
      super_liked_you: boolean;
      shared: string[];
    }>(CANDIDATE_SQL, [
      userId, // $1
      snapshot, // $2
      viewer.gender, // $3
      viewerAge, // $4
      GENDERS_FOR[viewer.interested_in], // $5
      viewer.age_min, // $6
      viewer.age_max, // $7
      maxMeters, // $8
      countries, // $9
      f.city, // $10
      f.onlineOnly ? ONLINE_WINDOW_MINUTES : null, // $11
      f.recentlyActive ? RECENT_WINDOW_DAYS : null, // $12
      f.verifiedOnly, // $13
      f.languages, // $14
      f.interests, // $15
      f.relationshipGoals, // $16
      viewer.relationship_goal, // $17
      settings.passResurfaceDays, // $18
      cursor?.s ?? null, // $19
      cursor?.id ?? null, // $20
      query.limit + 1, // $21
      POOL_SIZE, // $22
      priorityTiers(settings.tiers), // $23
    ]);

    const page = rows.slice(0, query.limit);
    const profiles = await this.profiles.getManyPublic(
      userId,
      page.map((r) => r.user_id),
    );
    const byId = new Map(profiles.map((p) => [p.userId, p]));
    const items: MatchCandidate[] = [];
    for (const r of page) {
      const profile = byId.get(r.user_id);
      if (profile) {
        items.push({ profile, superLikedYou: r.super_liked_you, sharedInterests: r.shared });
      }
    }
    const last = page[page.length - 1];
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ s: Number(last.score), id: last.user_id, t: snapshot.toISOString() })
          : null,
    };
  }

  /* --------------------------------- swipes -------------------------------- */

  async swipe(userId: string, input: SwipeInput): Promise<SwipeResult> {
    await this.features.require('match.enabled');
    if (input.targetId === userId)
      throw Errors.validation({ targetId: 'You cannot swipe yourself' });
    const { tier, limits } = await this.settings.limitsOf(this.pool, userId);
    const settings = await this.settings.settings();

    const matchId = await withTransaction(this.pool, async (tx) => {
      await this.lockPair(tx, userId, input.targetId);
      if (!(await this.canSwipe(tx, userId, input.targetId))) {
        throw new AppError(404, 'PROFILE_UNAVAILABLE', 'This profile is not available.');
      }

      if (input.action === 'like') {
        await this.consume(tx, userId, 'likes', limits.dailyLikes, 'LIKE_LIMIT_REACHED');
      } else if (input.action === 'super_like') {
        await this.consume(
          tx,
          userId,
          'super_likes',
          limits.dailySuperLikes,
          'SUPER_LIKE_LIMIT_REACHED',
        );
      }

      // A pass may be replaced once it is old enough to resurface; anything else is final.
      const inserted = await tx.query(
        `INSERT INTO swipes (swiper_id, target_id, action) VALUES ($1, $2, $3)
         ON CONFLICT (swiper_id, target_id) DO UPDATE
           SET action = EXCLUDED.action, created_at = now()
         WHERE swipes.action = 'pass'
           AND swipes.created_at < now() - make_interval(days => $4)
         RETURNING 1`,
        [userId, input.targetId, input.action, settings.passResurfaceDays],
      );
      if (inserted.rowCount === 0) {
        throw Errors.conflict('ALREADY_SWIPED', 'You already decided on this profile.');
      }

      if (input.action === 'pass') return null;

      if (input.action === 'super_like') {
        await insertOutboxEvent(tx, {
          aggregateType: 'user',
          aggregateId: input.targetId,
          eventType: 'match.super_liked',
          payload: { fromUserId: userId, toUserId: input.targetId },
        });
      }

      const reverse = await tx.query(
        `SELECT 1 FROM swipes WHERE swiper_id = $1 AND target_id = $2 AND action <> 'pass'`,
        [input.targetId, userId],
      );
      if (reverse.rowCount === 0) return null;

      const [a, b] = [userId, input.targetId].sort();
      const match = await tx.query<{ id: string }>(
        `INSERT INTO matches (user_a, user_b) VALUES ($1, $2)
         ON CONFLICT ON CONSTRAINT matches_pair_key DO NOTHING RETURNING id`,
        [a, b],
      );
      const id = match.rows[0]?.id;
      if (!id) return null;
      await insertOutboxEvent(tx, {
        aggregateType: 'match',
        aggregateId: id,
        eventType: 'match.created',
        payload: { matchId: id, userIds: [a, b] },
      });
      return id;
    });

    const [match, quota] = await Promise.all([
      matchId ? this.summary(matchId, userId) : null,
      this.quota(userId, tier),
    ]);
    return { action: input.action as SwipeAction, match, quota };
  }

  /** Undoes the most recent swipe (paid plans). A swipe that made a match cannot be undone. */
  async rewind(userId: string): Promise<{ candidate: MatchCandidate | null; quota: MatchQuota }> {
    await this.features.require('match.enabled');
    const { tier, limits } = await this.settings.limitsOf(this.pool, userId);
    if (!limits.canRewind) {
      throw Errors.forbidden('PREMIUM_REQUIRED', 'Rewind is part of Minglo Plus and above.', {
        feature: 'rewind',
      });
    }
    const targetId = await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ target_id: string }>(
        `SELECT target_id FROM swipes
          WHERE swiper_id = $1 AND created_at > now() - make_interval(hours => $2)
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [userId, REWIND_WINDOW_HOURS],
      );
      const last = rows[0];
      if (!last) throw Errors.conflict('NOTHING_TO_REWIND', 'There is nothing to undo.');
      await this.lockPair(tx, userId, last.target_id);
      const [a, b] = [userId, last.target_id].sort();
      const matched = await tx.query('SELECT 1 FROM matches WHERE user_a = $1 AND user_b = $2', [
        a,
        b,
      ]);
      if ((matched.rowCount ?? 0) > 0) {
        throw Errors.conflict('REWIND_NOT_POSSIBLE', 'You already matched with this person.');
      }
      await tx.query('DELETE FROM swipes WHERE swiper_id = $1 AND target_id = $2', [
        userId,
        last.target_id,
      ]);
      await tx.query(
        `INSERT INTO swipe_quotas (user_id, day, rewinds) VALUES ($1, $2, 1)
         ON CONFLICT (user_id, day) DO UPDATE SET rewinds = swipe_quotas.rewinds + 1`,
        [userId, utcDay()],
      );
      return last.target_id;
    });
    const [profile] = await this.profiles.getManyPublic(userId, [targetId]);
    const superLiked = await this.pool.query(
      `SELECT 1 FROM swipes WHERE swiper_id = $1 AND target_id = $2 AND action = 'super_like'`,
      [targetId, userId],
    );
    return {
      candidate: profile
        ? { profile, superLikedYou: (superLiked.rowCount ?? 0) > 0, sharedInterests: [] }
        : null,
      quota: await this.quota(userId, tier),
    };
  }

  /* -------------------------------- matches -------------------------------- */

  async matches(
    userId: string,
    query: { cursor?: string; limit: number },
  ): Promise<{ items: MatchSummary[]; nextCursor: string | null }> {
    let after: { t: string; id: string } | null = null;
    if (query.cursor) {
      try {
        after = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as {
          t: string;
          id: string;
        };
        if (Number.isNaN(Date.parse(after.t)) || !/^[0-9a-f-]{36}$/.test(after.id)) throw 0;
      } catch {
        throw Errors.validation({ cursor: 'Invalid cursor' });
      }
    }
    const { rows } = await this.pool.query<MatchRow>(
      `${MATCH_SELECT}
        WHERE (m.user_a = $1 OR m.user_b = $1) AND m.unmatched_at IS NULL
          AND ($2::timestamptz IS NULL OR (m.created_at, m.id) < ($2::timestamptz, $3::uuid))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $4`,
      [userId, after?.t ?? null, after?.id ?? null, query.limit + 1],
    );
    const page = rows.slice(0, query.limit);
    const items = await Promise.all(page.map((r) => this.toSummary(r)));
    const last = page[page.length - 1];
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? Buffer.from(
              JSON.stringify({ t: last.created_at.toISOString(), id: last.match_id }),
            ).toString('base64url')
          : null,
    };
  }

  async unmatch(userId: string, matchId: string): Promise<void> {
    const res = await withTransaction(this.pool, async (tx) => {
      const r = await tx.query<{ user_a: string; user_b: string }>(
        `UPDATE matches SET unmatched_at = now(), unmatched_by = $2
          WHERE id = $1 AND (user_a = $2 OR user_b = $2) AND unmatched_at IS NULL
          RETURNING user_a, user_b`,
        [matchId, userId],
      );
      const row = r.rows[0];
      if (row) {
        await insertOutboxEvent(tx, {
          aggregateType: 'match',
          aggregateId: matchId,
          eventType: 'match.unmatched',
          payload: { matchId, byUserId: userId, userIds: [row.user_a, row.user_b] },
        });
      }
      return row;
    });
    if (!res) throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found.');
  }

  /** How many people liked you; who they are only on plans that include it. */
  async likesReceived(userId: string): Promise<LikesReceived> {
    const { limits } = await this.settings.limitsOf(this.pool, userId);
    const { rows } = await this.pool.query<{ swiper_id: string; created_at: Date }>(
      `SELECT s.swiper_id, s.created_at FROM swipes s
         JOIN users u ON u.id = s.swiper_id AND u.status = 'active' AND u.deleted_at IS NULL
        WHERE s.target_id = $1 AND s.action <> 'pass'
          AND NOT EXISTS (SELECT 1 FROM swipes mine WHERE mine.swiper_id = $1 AND mine.target_id = s.swiper_id)
          AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = s.swiper_id)
                                                        OR (b.blocker_id = s.swiper_id AND b.blocked_id = $1))
        ORDER BY s.created_at DESC LIMIT 100`,
      [userId],
    );
    if (!limits.canSeeWhoLikedYou) return { count: rows.length, profiles: [] };
    const profiles = await this.profiles.getManyPublic(
      userId,
      rows.map((r) => r.swiper_id),
    );
    const when = new Map(rows.map((r) => [r.swiper_id, r.created_at.toISOString()]));
    return {
      count: rows.length,
      profiles: profiles.map((p) => ({
        matchId: '',
        matchedAt: when.get(p.userId) ?? '',
        userId: p.userId,
        displayName: p.displayName,
        age: p.age,
        verified: p.verified,
        photoUrl: p.photos[0]?.thumbUrl ?? null,
      })),
    };
  }

  /* ------------------------------ boosts/quota ----------------------------- */

  async boost(userId: string): Promise<MatchQuota> {
    await this.features.require('match.enabled');
    const { tier, limits } = await this.settings.limitsOf(this.pool, userId);
    const { boostMinutes } = await this.settings.settings();
    if (limits.monthlyBoosts <= 0) {
      throw Errors.forbidden('PREMIUM_REQUIRED', 'Boosts are part of Minglo Gold and above.', {
        feature: 'boost',
      });
    }
    await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`boost:${userId}`]);
      const { rows } = await tx.query<{ active: boolean; used: string }>(
        `SELECT bool_or(ends_at > now()) AS active,
                count(*) FILTER (WHERE source = 'membership'
                                 AND starts_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS used
           FROM profile_boosts WHERE user_id = $1`,
        [userId],
      );
      if (rows[0]?.active) throw Errors.conflict('BOOST_ACTIVE', 'Your boost is already running.');
      if (Number(rows[0]?.used ?? 0) >= limits.monthlyBoosts) {
        throw Errors.tooMany('BOOST_LIMIT_REACHED', 'You have used all boosts for this month.');
      }
      await tx.query(
        `INSERT INTO profile_boosts (user_id, ends_at, source)
         VALUES ($1, now() + make_interval(mins => $2), 'membership')`,
        [userId, boostMinutes],
      );
    });
    return this.quota(userId, tier);
  }

  async quota(userId: string, knownTier?: MatchQuota['tier']): Promise<MatchQuota> {
    const tier = knownTier ?? (await this.settings.tierOf(this.pool, userId));
    const limits = (await this.settings.settings()).tiers[tier];
    const { rows } = await this.pool.query<{
      likes: number | null;
      super_likes: number | null;
      boost_ends: Date | null;
      boosts_used: string;
      credits: number | null;
    }>(
      `SELECT q.likes, q.super_likes,
              (SELECT remaining FROM consumable_credits WHERE user_id = $1 AND kind = 'super_like') AS credits,
              (SELECT max(ends_at) FROM profile_boosts WHERE user_id = $1 AND ends_at > now()) AS boost_ends,
              (SELECT count(*) FROM profile_boosts WHERE user_id = $1 AND source = 'membership'
                  AND starts_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS boosts_used
         FROM (SELECT 1) one
         LEFT JOIN swipe_quotas q ON q.user_id = $1 AND q.day = $2`,
      [userId, utcDay()],
    );
    const r = rows[0];
    const likes = r?.likes ?? 0;
    return {
      tier,
      likesLeft:
        limits.dailyLikes === 'unlimited' ? 'unlimited' : Math.max(0, limits.dailyLikes - likes),
      superLikesLeft: Math.max(0, limits.dailySuperLikes - (r?.super_likes ?? 0)),
      superLikeCredits: r?.credits ?? 0,
      boostsLeft: Math.max(0, limits.monthlyBoosts - Number(r?.boosts_used ?? 0)),
      canRewind: limits.canRewind,
      canSeeWhoLikedYou: limits.canSeeWhoLikedYou,
      advancedFilters: limits.advancedFilters,
      activeBoostEndsAt: r?.boost_ends?.toISOString() ?? null,
      resetsAt: nextUtcMidnight(),
    };
  }

  /* --------------------------------- filters ------------------------------- */

  async filters(userId: string): Promise<MatchFilters> {
    const { rows } = await this.pool.query<{
      country_codes: string[];
      city: string | null;
      online_only: boolean;
      recently_active: boolean;
      verified_only: boolean;
      languages: string[];
      interests: string[];
      relationship_goals: RelationshipGoal[] | string;
    }>('SELECT * FROM match_filters WHERE user_id = $1', [userId]);
    const r = rows[0];
    if (!r) return { ...EMPTY_FILTERS };
    return {
      countryCodes: r.country_codes,
      city: r.city,
      onlineOnly: r.online_only,
      recentlyActive: r.recently_active,
      verifiedOnly: r.verified_only,
      languages: r.languages,
      interests: r.interests,
      relationshipGoals: parsePgArray(r.relationship_goals) as RelationshipGoal[],
    };
  }

  async updateFilters(userId: string, input: MatchFiltersInput): Promise<MatchFilters> {
    if (input.interests?.length) {
      const { rows } = await this.pool.query<{ n: string }>(
        'SELECT count(*) AS n FROM interests WHERE slug = ANY($1::text[]) AND is_active',
        [input.interests],
      );
      if (Number(rows[0]?.n) !== new Set(input.interests).size) {
        throw Errors.validation({ interests: 'Unknown interest' });
      }
    }
    const next = { ...(await this.filters(userId)), ...input };
    await this.pool.query(
      `INSERT INTO match_filters (user_id, country_codes, city, online_only, recently_active,
                                  verified_only, languages, interests, relationship_goals, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::relationship_goal[], now())
       ON CONFLICT (user_id) DO UPDATE SET
         country_codes = EXCLUDED.country_codes, city = EXCLUDED.city,
         online_only = EXCLUDED.online_only, recently_active = EXCLUDED.recently_active,
         verified_only = EXCLUDED.verified_only, languages = EXCLUDED.languages,
         interests = EXCLUDED.interests, relationship_goals = EXCLUDED.relationship_goals,
         updated_at = now()`,
      [
        userId,
        [...new Set(next.countryCodes)],
        next.city || null,
        next.onlineOnly,
        next.recentlyActive,
        next.verifiedOnly,
        [...new Set(next.languages)],
        [...new Set(next.interests)],
        [...new Set(next.relationshipGoals)],
      ],
    );
    return this.filters(userId);
  }

  /* -------------------------------- helpers -------------------------------- */

  private async viewer(userId: string): Promise<ViewerRow> {
    const { rows } = await this.pool.query<ViewerRow>(
      `SELECT p.gender, u.date_of_birth, p.country_code, p.relationship_goal,
              pr.interested_in, pr.age_min, pr.age_max, pr.max_distance_km,
              EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = u.id) AS has_location
         FROM users u JOIN profiles p ON p.user_id = u.id JOIN user_preferences pr ON pr.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    if (!rows[0]) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    return rows[0];
  }

  /** Serialises concurrent swipes between the same two people. */
  private async lockPair(tx: PoolClient, a: string, b: string): Promise<void> {
    const key = [a, b].sort().join(':');
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`pair:${key}`]);
  }

  /** Both people must be active and visible to each other. */
  private async canSwipe(tx: Queryable, userId: string, targetId: string): Promise<boolean> {
    const { rows } = await tx.query(
      `SELECT 1
         FROM users t JOIN profiles p ON p.user_id = t.id JOIN user_preferences pr ON pr.user_id = t.id
         JOIN users me ON me.id = $1 AND me.status = 'active' AND me.deleted_at IS NULL
        WHERE t.id = $2 AND t.status = 'active' AND t.deleted_at IS NULL AND NOT p.is_paused
          AND NOT EXISTS (SELECT 1 FROM account_deletion_requests d
                           WHERE d.user_id = t.id AND d.status = 'scheduled')
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $1 AND b.blocked_id = t.id)
                              OR (b.blocker_id = t.id AND b.blocked_id = $1))
          AND ((pr.show_in_discovery AND NOT pr.incognito)
               OR EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = t.id AND s.target_id = $1
                            AND s.action <> 'pass'))`,
      [userId, targetId],
    );
    return rows.length > 0;
  }

  private async consume(
    tx: PoolClient,
    userId: string,
    column: 'likes' | 'super_likes',
    limit: number | 'unlimited',
    code: string,
  ): Promise<void> {
    const max = limit === 'unlimited' ? null : limit;
    const message =
      column === 'likes'
        ? 'You have used your likes for today.'
        : 'You have used your Super Likes for today.';
    const res =
      max !== null && max <= 0
        ? { rowCount: 0 }
        : await tx.query(
            `INSERT INTO swipe_quotas (user_id, day, ${column}) VALUES ($1, $2, 1)
             ON CONFLICT (user_id, day) DO UPDATE SET ${column} = swipe_quotas.${column} + 1
             WHERE $3::int IS NULL OR swipe_quotas.${column} < $3::int
             RETURNING 1`,
            [userId, utcDay(), max],
          );
    if (res.rowCount === 0 && column === 'super_likes') {
      // Past the daily allowance, use a Super Like bought with coins.
      const credit = await tx.query(
        `UPDATE consumable_credits SET remaining = remaining - 1, updated_at = now()
          WHERE user_id = $1 AND kind = 'super_like' AND remaining > 0 RETURNING 1`,
        [userId],
      );
      if (credit.rowCount) return;
    }
    if (res.rowCount === 0) throw Errors.tooMany(code, message);
  }

  private async summary(matchId: string, viewerId: string): Promise<MatchSummary | null> {
    const { rows } = await this.pool.query<MatchRow>(`${MATCH_SELECT} WHERE m.id = $2`, [
      viewerId,
      matchId,
    ]);
    return rows[0] ? this.toSummary(rows[0]) : null;
  }

  private async toSummary(r: MatchRow): Promise<MatchSummary> {
    return {
      matchId: r.match_id,
      matchedAt: r.created_at.toISOString(),
      userId: r.other_id,
      displayName: r.display_name,
      age: calculateAge(r.date_of_birth),
      verified: r.is_verified,
      photoUrl: r.thumb_key ? await this.storage.signDownload(r.thumb_key) : null,
    };
  }
}

interface MatchRow {
  match_id: string;
  created_at: Date;
  other_id: string;
  display_name: string;
  date_of_birth: Date;
  is_verified: boolean;
  thumb_key: string | null;
}

/** $1 is always the viewer. */
const MATCH_SELECT = `
  SELECT m.id AS match_id, m.created_at, o.id AS other_id, p.display_name, o.date_of_birth, p.is_verified,
         (SELECT ph.thumb_key FROM profile_photos ph
           WHERE ph.user_id = o.id AND ph.moderation_status = 'approved'
           ORDER BY ph.position LIMIT 1) AS thumb_key
    FROM matches m
    JOIN users o ON o.id = CASE WHEN m.user_a = $1 THEN m.user_b ELSE m.user_a END
    JOIN profiles p ON p.user_id = o.id`;

const EMPTY_FILTERS: MatchFilters = {
  countryCodes: [],
  city: null,
  onlineOnly: false,
  recentlyActive: false,
  verifiedOnly: false,
  languages: [],
  interests: [],
  relationshipGoals: [],
};

/** node-postgres returns arrays of custom enums as '{a,b}' strings. */
function parsePgArray(value: string[] | string): string[] {
  if (Array.isArray(value)) return value;
  const inner = value.replace(/^\{|\}$/g, '');
  return inner ? inner.split(',') : [];
}

/**
 * Candidate selection. The pool is bounded and index-driven (GiST distance or
 * country index, then most recently active); only that pool is scored and
 * sorted, and pages continue with a keyset cursor on (score, user id).
 *
 * Score (higher first):
 *   liked you 25 / super liked you 40 · same relationship goal 15 ·
 *   shared interests 4 each (max 20) · proximity up to 20 ·
 *   active today 15 / this week 8 · profile quality up to 15 · active boost 30
 */
const CANDIDATE_SQL = `
WITH me AS (
  SELECT l.location FROM (SELECT 1) one LEFT JOIN user_locations l ON l.user_id = $1
),
my_interests AS (
  SELECT interest_id FROM user_interests WHERE user_id = $1
),
pool AS (
  SELECT u.id, u.last_active_at, p.is_verified, p.completion_percent, p.relationship_goal,
         CASE WHEN $8::float8 IS NULL OR cl.location IS NULL THEN NULL
              ELSE ST_Distance(cl.location, me.location) END AS meters
    FROM users u
    JOIN profiles p ON p.user_id = u.id
    JOIN user_preferences pr ON pr.user_id = u.id
    CROSS JOIN me
    LEFT JOIN user_locations cl ON cl.user_id = u.id
   WHERE u.id <> $1
     AND u.status = 'active' AND u.deleted_at IS NULL
     AND NOT p.is_paused AND pr.show_in_discovery
     -- viewer's preferences
     AND ($5::gender[] IS NULL OR p.gender = ANY($5::gender[]))
     AND u.date_of_birth <= ($2::timestamptz::date - make_interval(years => $6))::date
     AND u.date_of_birth > ($2::timestamptz::date - make_interval(years => $7 + 1))::date
     AND ($8::float8 IS NULL OR ST_DWithin(cl.location, me.location, $8::float8))
     AND (cardinality($9::text[]) = 0 OR p.country_code = ANY($9::text[]))
     AND ($10::text IS NULL OR lower(p.city) = lower($10::text))
     AND ($11::int IS NULL OR u.last_active_at >= $2::timestamptz - make_interval(mins => $11::int))
     AND ($12::int IS NULL OR u.last_active_at >= $2::timestamptz - make_interval(days => $12::int))
     AND (NOT $13::boolean OR p.is_verified)
     AND (cardinality($14::text[]) = 0 OR p.languages && $14::text[])
     AND (cardinality($15::text[]) = 0 OR EXISTS (
            SELECT 1 FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
             WHERE ui.user_id = u.id AND i.slug = ANY($15::text[])))
     AND (cardinality($16::relationship_goal[]) = 0 OR p.relationship_goal = ANY($16::relationship_goal[]))
     -- candidate's preferences must include the viewer too
     AND (pr.interested_in = 'everyone'
          OR (pr.interested_in = 'women' AND $3::gender = 'woman')
          OR (pr.interested_in = 'men' AND $3::gender = 'man'))
     AND $4::int BETWEEN pr.age_min AND pr.age_max
     -- eligibility and safety
     AND (NOT pr.incognito OR EXISTS (SELECT 1 FROM swipes inc
            WHERE inc.swiper_id = u.id AND inc.target_id = $1 AND inc.action <> 'pass'))
     AND EXISTS (SELECT 1 FROM profile_photos ph WHERE ph.user_id = u.id AND ph.moderation_status = 'approved')
     AND NOT EXISTS (SELECT 1 FROM account_deletion_requests d WHERE d.user_id = u.id AND d.status = 'scheduled')
     AND NOT EXISTS (SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = $1))
     AND NOT EXISTS (SELECT 1 FROM swipes s
                      WHERE s.swiper_id = $1 AND s.target_id = u.id
                        AND (s.action <> 'pass' OR s.created_at > $2::timestamptz - make_interval(days => $18)))
   ORDER BY u.last_active_at DESC NULLS LAST, u.id
   LIMIT $22
),
scored AS (
  SELECT c.id,
         round((
           coalesce((SELECT CASE s.action WHEN 'super_like' THEN 40 WHEN 'like' THEN 25 ELSE 0 END
                       FROM swipes s WHERE s.swiper_id = c.id AND s.target_id = $1), 0)
         + CASE WHEN $17::relationship_goal IS NOT NULL AND c.relationship_goal = $17::relationship_goal THEN 15 ELSE 0 END
         + least(si.shared_count, 5) * 4
         + CASE WHEN c.meters IS NULL THEN 5 ELSE 20 * greatest(0, 1 - c.meters / $8::float8) END
         + CASE WHEN c.last_active_at >= $2::timestamptz - interval '1 day' THEN 15
                WHEN c.last_active_at >= $2::timestamptz - interval '7 days' THEN 8 ELSE 0 END
         + c.completion_percent / 10.0 + CASE WHEN c.is_verified THEN 5 ELSE 0 END
         + CASE WHEN EXISTS (SELECT 1 FROM profile_boosts bo WHERE bo.user_id = c.id
                              AND bo.starts_at <= $2::timestamptz AND bo.ends_at > $2::timestamptz) THEN 30 ELSE 0 END
         -- Priority discovery for the tiers that include it (Minglo VIP by default).
         + CASE WHEN cardinality($23::text[]) > 0 AND EXISTS (
                  SELECT 1 FROM membership_grants mg
                   WHERE mg.user_id = c.id AND mg.tier = ANY($23::text[]) AND mg.revoked_at IS NULL
                     AND mg.starts_at <= $2::timestamptz
                     AND (mg.ends_at IS NULL OR mg.ends_at > $2::timestamptz)) THEN 10 ELSE 0 END
         )::numeric, 4) AS score,
         EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = c.id AND s.target_id = $1
                  AND s.action = 'super_like') AS super_liked_you,
         si.shared
    FROM pool c
    CROSS JOIN LATERAL (
      SELECT count(*) AS shared_count, coalesce(array_agg(i.slug ORDER BY i.slug), '{}') AS shared
        FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
       WHERE ui.user_id = c.id AND ui.interest_id IN (SELECT interest_id FROM my_interests)
    ) si
)
SELECT id AS user_id, score, super_liked_you, shared
  FROM scored
 WHERE $19::numeric IS NULL OR (score, id) < ($19::numeric, $20::uuid)
 ORDER BY score DESC, id DESC
 LIMIT $21`;
