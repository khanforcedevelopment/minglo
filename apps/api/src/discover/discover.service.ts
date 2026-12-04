import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { calculateAge } from '@minglo/security';
import type {
  DiscoverCard,
  DiscoverPage,
  DiscoverSettings,
  DiscoverSort,
  Gender,
  RelationshipGoal,
  VisitorsPage,
} from '@minglo/types';
import type { DiscoverQueryInput, DiscoverSettingsInput } from '@minglo/validation';
import type { Redis } from 'ioredis';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { FeaturesService } from '../profiles/features.service';
import { ProfileService } from '../profiles/profile.service';
import { type KeysetCursor, decodeKeyset, encodeKeyset, toPerson } from './people';

/** Rows considered by the "For you" ranking per page; keeps it index-bound. */
const POOL_SIZE = 1000;
const ONLINE_WINDOW_MINUTES = 10;
/** Visitors a plan without `canSeeAllVisitors` can see. */
const FREE_VISITORS = 3;
const VISITOR_WINDOW_DAYS = 30;
const MAX_VISITORS = 100;

const DEFAULT_SORT: Record<DiscoverQueryInput['section'], DiscoverSort> = {
  for_you: 'recommended',
  nearby: 'distance',
  online: 'active',
  new: 'newest',
  worldwide: 'active',
  verified: 'active',
};

const GENDERS_FOR: Record<'women' | 'men' | 'everyone', Gender[] | null> = {
  women: ['woman'],
  men: ['man'],
  everyone: null,
};

const DEFAULT_SETTINGS: DiscoverSettings = {
  mode: 'both',
  shareVisits: true,
  messageRequests: 'everyone',
  friendRequests: 'everyone',
};

interface Viewer {
  gender: Gender;
  date_of_birth: Date;
  country_code: string;
  relationship_goal: RelationshipGoal | null;
  interested_in: 'women' | 'men' | 'everyone';
  age_min: number;
  age_max: number;
  max_distance_km: number;
  has_location: boolean;
  interests: string[];
}

interface CachedPage {
  ids: string[];
  nextCursor: string | null;
  needsLocation: boolean;
}

/** Visibility and safety rules every Discover list applies (viewer = `me`). */
const eligible = (me: string) => `
      u.id <> ${me}
  AND u.status = 'active' AND u.deleted_at IS NULL
  AND NOT p.is_paused AND pr.show_in_discovery
  AND (NOT pr.incognito OR incognito_allows(u.id, ${me}))
  AND EXISTS (SELECT 1 FROM profile_photos ph WHERE ph.user_id = u.id AND ph.moderation_status = 'approved')
  AND NOT EXISTS (SELECT 1 FROM account_deletion_requests d WHERE d.user_id = u.id AND d.status = 'scheduled')
  AND NOT EXISTS (SELECT 1 FROM user_blocks b
                   WHERE (b.blocker_id = ${me} AND b.blocked_id = u.id)
                      OR (b.blocker_id = u.id AND b.blocked_id = ${me}))`;

/**
 * Minglo Discover: browse people without swiping. Sections (nearby, online,
 * new, worldwide, verified, for you), filters, sorting, keyset pagination,
 * search and profile visitors. Result pages (ids only) are cached briefly in
 * Redis; profiles are always loaded fresh so blocks and privacy changes apply
 * immediately.
 */
@Injectable()
export class DiscoverService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly settings: MatchSettingsService,
    private readonly profiles: ProfileService,
    private readonly features: FeaturesService,
  ) {}

  /* ---------------------------------- feed --------------------------------- */

  async feed(userId: string, q: DiscoverQueryInput): Promise<DiscoverPage> {
    await this.features.require('discover.enabled');
    const settings = await this.settings.settings();
    const key = `discover:v1:${userId}:${createHash('sha1').update(JSON.stringify(q)).digest('hex')}`;
    let page: CachedPage | null = null;
    const hit = await this.redis.get(key);
    if (hit) {
      try {
        page = JSON.parse(hit) as CachedPage;
      } catch {
        page = null;
      }
    }
    const viewer = await this.viewer(userId);
    if (!page) {
      page = await this.select(userId, viewer, q, settings.newMemberDays);
      await this.redis.set(key, JSON.stringify(page), 'EX', settings.discoverCacheSeconds);
    }
    const profiles = await this.profiles.getManyPublic(userId, page.ids);
    const mine = new Set(viewer.interests);
    const items: DiscoverCard[] = profiles.map((p) => ({
      userId: p.userId,
      displayName: p.displayName,
      age: p.age,
      city: p.city,
      countryCode: p.countryCode,
      verified: p.verified,
      activity: p.activity,
      distance: p.distance,
      photoUrl: p.photos[0]?.thumbUrl ?? p.photos[0]?.url ?? null,
      sharedInterests: p.interests.filter((i) => mine.has(i)),
    }));
    return { items, nextCursor: page.nextCursor, needsLocation: page.needsLocation };
  }

  private async select(
    userId: string,
    viewer: Viewer,
    q: DiscoverQueryInput,
    newMemberDays: number,
  ): Promise<CachedPage> {
    const cursor = decodeKeyset(q.cursor);
    if (q.section === 'nearby' && !viewer.has_location) {
      return { ids: [], nextCursor: null, needsLocation: true };
    }
    let sort = q.sort ?? DEFAULT_SORT[q.section];
    if (sort === 'distance' && !viewer.has_location) sort = 'active';
    if (cursor && cursor.s !== sort) throw Errors.validation({ cursor: 'Invalid cursor' });

    const snapshot = cursor?.t ? new Date(cursor.t) : new Date();
    const dating = q.mode === 'dating';
    const defaultKm =
      q.section === 'nearby' || q.section === 'for_you' ? viewer.max_distance_km : null;
    const km = viewer.has_location ? (q.distanceKm ?? defaultKm) : null;
    const countries =
      q.countryCodes && q.countryCodes.length > 0
        ? q.countryCodes
        : q.section === 'for_you' && !viewer.has_location
          ? [viewer.country_code]
          : [];

    const params: unknown[] = [];
    const $ = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const me = $(userId);
    const now = `${$(snapshot)}::timestamptz`;
    const conds = [eligible(me), `coalesce(ds.mode, 'both') IN ('both', ${$(q.mode)})`];
    const ageMin = q.ageMin ?? (dating ? viewer.age_min : 18);
    const ageMax = q.ageMax ?? (dating ? viewer.age_max : 99);
    conds.push(
      `u.date_of_birth <= (${now}::date - make_interval(years => ${$(ageMin)}::int))::date`,
      `u.date_of_birth > (${now}::date - make_interval(years => ${$(ageMax)}::int + 1))::date`,
    );
    if (dating) {
      const genders = GENDERS_FOR[viewer.interested_in];
      if (genders) conds.push(`p.gender = ANY(${$(genders)}::gender[])`);
      // Dating is two-way: the other person's preferences must include the viewer.
      const g = `${$(viewer.gender)}::gender`;
      conds.push(
        `(pr.interested_in = 'everyone' OR (pr.interested_in = 'women' AND ${g} = 'woman')
          OR (pr.interested_in = 'men' AND ${g} = 'man'))`,
        `${$(calculateAge(viewer.date_of_birth, snapshot))}::int BETWEEN pr.age_min AND pr.age_max`,
      );
    }
    const maxMeters = km ? km * 1000 : null;
    if (maxMeters) conds.push(`ST_DWithin(cl.location, me.location, ${$(maxMeters)}::float8)`);
    if (countries.length > 0) conds.push(`p.country_code = ANY(${$(countries)}::text[])`);
    if (q.city) conds.push(`lower(p.city) = lower(${$(q.city)})`);
    if (q.section === 'online' || q.onlineOnly) {
      conds.push(`u.last_active_at >= ${now} - make_interval(mins => ${ONLINE_WINDOW_MINUTES})`);
    }
    if (q.section === 'verified' || q.verifiedOnly) conds.push('p.is_verified');
    if (q.languages?.length) conds.push(`p.languages && ${$(q.languages)}::text[]`);
    if (q.interests?.length) {
      conds.push(`EXISTS (SELECT 1 FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
                           WHERE ui.user_id = u.id AND i.slug = ANY(${$(q.interests)}::text[]))`);
    }
    if (q.goals?.length) {
      conds.push(`p.relationship_goal = ANY(${$(q.goals)}::relationship_goal[])`);
    }
    if (q.section === 'new') {
      conds.push(`u.created_at >= ${now} - make_interval(days => ${$(newMemberDays)}::int)`);
    }

    const from = `
      FROM users u
      JOIN profiles p ON p.user_id = u.id
      JOIN user_preferences pr ON pr.user_id = u.id
      LEFT JOIN discover_settings ds ON ds.user_id = u.id
      LEFT JOIN user_locations cl ON cl.user_id = u.id
      CROSS JOIN me
     WHERE ${conds.join('\n       AND ')}`;
    const withMe = `WITH me AS (SELECT l.location FROM (SELECT 1) one LEFT JOIN user_locations l ON l.user_id = ${me})`;

    let sql: string;
    if (sort === 'active') {
      const after = cursor
        ? `WHERE (x.k, x.id) < (${$(cursor.k)}::timestamptz, ${$(cursor.id)}::uuid)`
        : '';
      sql = `${withMe}
        SELECT x.id, x.k FROM (SELECT u.id, u.last_active_at AS k ${from} AND u.last_active_at IS NOT NULL) x
        ${after} ORDER BY x.k DESC, x.id DESC LIMIT ${$(q.limit + 1)}`;
    } else if (sort === 'newest') {
      const after = cursor ? `WHERE x.id < ${$(cursor.id)}::uuid` : '';
      sql = `${withMe}
        SELECT x.id, NULL AS k FROM (SELECT u.id ${from}) x
        ${after} ORDER BY x.id DESC LIMIT ${$(q.limit + 1)}`;
    } else if (sort === 'distance') {
      // Whole-kilometre buckets: the order never reveals more than the profile does.
      const after = cursor
        ? `WHERE (x.k, x.id) > (${$(cursor.k)}::int, ${$(cursor.id)}::uuid)`
        : '';
      sql = `${withMe}
        SELECT x.id, x.k FROM (
          SELECT u.id, ceil(ST_Distance(cl.location, me.location) / 1000)::int AS k
          ${from} AND cl.location IS NOT NULL AND me.location IS NOT NULL) x
        ${after} ORDER BY x.k, x.id LIMIT ${$(q.limit + 1)}`;
    } else {
      const norm = maxMeters ?? viewer.max_distance_km * 1000;
      const goal = dating ? $(viewer.relationship_goal) : 'NULL';
      const after = cursor
        ? `WHERE (x.k, x.id) < (${$(cursor.k)}::numeric, ${$(cursor.id)}::uuid)`
        : '';
      sql = `${withMe},
        pool AS (
          SELECT u.id, u.last_active_at, p.is_verified, p.completion_percent, p.relationship_goal,
                 CASE WHEN cl.location IS NULL OR me.location IS NULL THEN NULL
                      ELSE ST_Distance(cl.location, me.location) END AS meters
          ${from}
          ORDER BY u.last_active_at DESC NULLS LAST, u.id
          LIMIT ${$(POOL_SIZE)}
        ),
        scored AS (
          SELECT c.id, round((
              least((SELECT count(*) FROM user_interests a JOIN user_interests b
                       ON b.interest_id = a.interest_id AND b.user_id = ${me}
                      WHERE a.user_id = c.id), 5) * 6
            + CASE WHEN ${goal}::relationship_goal IS NOT NULL
                    AND c.relationship_goal = ${goal}::relationship_goal THEN 10 ELSE 0 END
            + CASE WHEN c.meters IS NULL THEN 5
                   ELSE 20 * greatest(0, 1 - c.meters / ${$(norm)}::float8) END
            + CASE WHEN c.last_active_at >= ${now} - interval '1 day' THEN 15
                   WHEN c.last_active_at >= ${now} - interval '7 days' THEN 8 ELSE 0 END
            + c.completion_percent / 10.0 + CASE WHEN c.is_verified THEN 5 ELSE 0 END
            + CASE WHEN EXISTS (SELECT 1 FROM profile_boosts bo WHERE bo.user_id = c.id
                                 AND bo.starts_at <= ${now} AND bo.ends_at > ${now}) THEN 20 ELSE 0 END
          )::numeric, 4) AS k
          FROM pool c
        )
        SELECT x.id, x.k FROM scored x ${after}
         ORDER BY x.k DESC, x.id DESC LIMIT ${$(q.limit + 1)}`;
    }

    const { rows } = await this.pool.query<{ id: string; k: Date | string | number | null }>(
      sql,
      params,
    );
    const pageRows = rows.slice(0, q.limit);
    const last = pageRows[pageRows.length - 1];
    let nextCursor: string | null = null;
    if (rows.length > q.limit && last) {
      const k =
        last.k instanceof Date ? last.k.toISOString() : last.k === null ? null : Number(last.k);
      const c: KeysetCursor = { k, id: last.id, s: sort };
      if (sort === 'recommended') c.t = snapshot.toISOString();
      nextCursor = encodeKeyset(c);
    }
    return { ids: pageRows.map((r) => r.id), nextCursor, needsLocation: false };
  }

  /* --------------------------------- search -------------------------------- */

  async search(
    userId: string,
    input: { q: string; cursor?: string; limit: number },
  ): Promise<DiscoverPage> {
    await this.features.require('discover.enabled');
    const cursor = decodeKeyset(input.cursor);
    const term = input.q.trim();
    const prefix = `${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const slug = term.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const params: unknown[] = [userId, term, prefix, slug];
    let after = '';
    if (cursor) {
      if (typeof cursor.k !== 'number') throw Errors.validation({ cursor: 'Invalid cursor' });
      params.push(cursor.k, cursor.id);
      after = 'WHERE (x.k, x.id) < ($5::numeric, $6::uuid)';
    }
    params.push(input.limit + 1);
    const { rows } = await this.pool.query<{ id: string; k: string }>(
      `SELECT x.id, x.k FROM (
         SELECT u.id, round(greatest(
                  similarity(p.display_name, $2),
                  CASE WHEN p.display_name ILIKE $3 THEN 1 ELSE 0 END,
                  CASE WHEN EXISTS (SELECT 1 FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
                                     WHERE ui.user_id = u.id AND i.slug = $4) THEN 0.5 ELSE 0 END
                )::numeric, 4) AS k
           FROM users u
           JOIN profiles p ON p.user_id = u.id
           JOIN user_preferences pr ON pr.user_id = u.id
          WHERE ${eligible('$1')}
            AND (p.display_name ILIKE $3 OR p.display_name % $2
                 OR EXISTS (SELECT 1 FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
                             WHERE ui.user_id = u.id AND i.slug = $4))
       ) x ${after}
       ORDER BY x.k DESC, x.id DESC
       LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, input.limit);
    const viewer = await this.viewer(userId);
    const mine = new Set(viewer.interests);
    const profiles = await this.profiles.getManyPublic(
      userId,
      page.map((r) => r.id),
    );
    const last = page[page.length - 1];
    return {
      items: profiles.map((p) => ({
        userId: p.userId,
        displayName: p.displayName,
        age: p.age,
        city: p.city,
        countryCode: p.countryCode,
        verified: p.verified,
        activity: p.activity,
        distance: p.distance,
        photoUrl: p.photos[0]?.thumbUrl ?? p.photos[0]?.url ?? null,
        sharedInterests: p.interests.filter((i) => mine.has(i)),
      })),
      nextCursor:
        rows.length > input.limit && last
          ? encodeKeyset({ k: Number(last.k), id: last.id, s: 'search' })
          : null,
      needsLocation: false,
    };
  }

  /* -------------------------------- visitors ------------------------------- */

  async visitors(userId: string): Promise<VisitorsPage> {
    await this.features.require('discover.enabled');
    const mine = await this.getSettings(userId);
    // Visitors are reciprocal: hide your visits and you don't see theirs.
    if (!mine.shareVisits) return { total: 0, items: [], locked: 0, sharing: false };
    const { limits } = await this.settings.limitsOf(this.pool, userId);
    const visible = limits.canSeeAllVisitors ? MAX_VISITORS : FREE_VISITORS;
    const { rows } = await this.pool.query<{
      visitor_id: string;
      last_visited_at: Date;
      total: string;
    }>(
      `SELECT v.visitor_id, v.last_visited_at, count(*) OVER () AS total
         FROM profile_visits v
        WHERE v.visited_id = $1 AND v.last_visited_at > now() - make_interval(days => $2)
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $1 AND b.blocked_id = v.visitor_id)
                              OR (b.blocker_id = v.visitor_id AND b.blocked_id = $1))
        ORDER BY v.last_visited_at DESC
        LIMIT $3`,
      [userId, VISITOR_WINDOW_DAYS, visible],
    );
    const total = rows[0] ? Number(rows[0].total) : 0;
    const profiles = await this.profiles.getManyPublic(
      userId,
      rows.map((r) => r.visitor_id),
    );
    const at = new Map(rows.map((r) => [r.visitor_id, r.last_visited_at]));
    return {
      total,
      items: profiles.map((p) => toPerson(p, at.get(p.userId)!)),
      locked: Math.max(0, total - rows.length),
      sharing: true,
    };
  }

  /* -------------------------------- settings ------------------------------- */

  async getSettings(userId: string): Promise<DiscoverSettings> {
    const { rows } = await this.pool.query<{
      mode: DiscoverSettings['mode'];
      share_visits: boolean;
      message_requests: DiscoverSettings['messageRequests'];
      friend_requests: DiscoverSettings['friendRequests'];
    }>(
      'SELECT mode, share_visits, message_requests, friend_requests FROM discover_settings WHERE user_id = $1',
      [userId],
    );
    const r = rows[0];
    if (!r) return { ...DEFAULT_SETTINGS };
    return {
      mode: r.mode,
      shareVisits: r.share_visits,
      messageRequests: r.message_requests,
      friendRequests: r.friend_requests,
    };
  }

  async updateSettings(userId: string, input: DiscoverSettingsInput): Promise<DiscoverSettings> {
    const next = { ...(await this.getSettings(userId)), ...input };
    await this.pool.query(
      `INSERT INTO discover_settings (user_id, mode, share_visits, message_requests, friend_requests)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE
         SET mode = EXCLUDED.mode, share_visits = EXCLUDED.share_visits,
             message_requests = EXCLUDED.message_requests, friend_requests = EXCLUDED.friend_requests,
             updated_at = now()`,
      [userId, next.mode, next.shareVisits, next.messageRequests, next.friendRequests],
    );
    return next;
  }

  /* --------------------------------- helpers ------------------------------- */

  private async viewer(userId: string): Promise<Viewer> {
    const { rows } = await this.pool.query<Viewer>(
      `SELECT p.gender, u.date_of_birth, p.country_code, p.relationship_goal,
              pr.interested_in, pr.age_min, pr.age_max, pr.max_distance_km,
              EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = u.id) AS has_location,
              coalesce((SELECT array_agg(i.slug) FROM user_interests ui JOIN interests i ON i.id = ui.interest_id
                         WHERE ui.user_id = u.id), '{}') AS interests
         FROM users u JOIN profiles p ON p.user_id = u.id JOIN user_preferences pr ON pr.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    if (!rows[0]) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    return rows[0];
  }
}
