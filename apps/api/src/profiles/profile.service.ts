import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import { bucketDistanceKm, calculateAge, containsContactInfo } from '@minglo/security';
import { randomToken } from '@minglo/security/node';
import type { ApiEnv } from '@minglo/config';
import type {
  ActivityStatus,
  DiscoveryPreferences,
  Gender,
  MyProfile,
  PrivacySettings,
  PublicProfile,
  RelationshipGoal,
  ShareLink,
  VerificationState,
} from '@minglo/types';
import type {
  LocationUpdateInput,
  PreferencesUpdateInput,
  PrivacyUpdateInput,
  ProfileUpdateInput,
  PromptAnswersInput,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { AppError, Errors } from '../common/app-error';
import { RiskService } from '../auth/risk.service';
import { API_ENV, PG_POOL, REDIS } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { refreshCompletion } from './completion';
import { FeaturesService } from './features.service';
import { PhotosService } from './photos.service';

interface ProfileRow {
  user_id: string;
  status: string;
  date_of_birth: Date;
  last_active_at: Date | null;
  display_name: string;
  gender: Gender;
  pronouns: string | null;
  bio: string | null;
  country_code: string;
  city: string | null;
  relationship_goal: RelationshipGoal | null;
  occupation: string | null;
  education: string | null;
  height_cm: number | null;
  languages: string[];
  hobbies: string[];
  is_verified: boolean;
  is_paused: boolean;
  interested_in: DiscoveryPreferences['interestedIn'];
  age_min: number;
  age_max: number;
  max_distance_km: number;
  show_in_discovery: boolean;
  hide_distance: boolean;
  hide_online_status: boolean;
  incognito: boolean;
  interests: string[];
  prompts: { prompt: string; answer: string }[];
  has_location: boolean;
}

const PROFILE_SELECT = `
  SELECT u.id AS user_id, u.status, u.date_of_birth, u.last_active_at,
         p.display_name, p.gender, p.pronouns, p.bio, p.country_code, p.city, p.relationship_goal,
         p.occupation, p.education, p.height_cm, p.languages, p.hobbies, p.is_verified, p.is_paused,
         pr.interested_in, pr.age_min, pr.age_max, pr.max_distance_km, pr.show_in_discovery,
         pr.hide_distance, pr.hide_online_status, pr.incognito,
         coalesce((SELECT array_agg(i.slug ORDER BY i.slug) FROM user_interests ui
                     JOIN interests i ON i.id = ui.interest_id WHERE ui.user_id = u.id), '{}') AS interests,
         coalesce((SELECT json_agg(json_build_object('prompt', q.slug, 'answer', a.answer) ORDER BY a.position)
                     FROM profile_prompt_answers a JOIN profile_prompts q ON q.id = a.prompt_id
                    WHERE a.user_id = u.id), '[]') AS prompts,
         EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = u.id) AS has_location
    FROM users u
    JOIN profiles p ON p.user_id = u.id
    JOIN user_preferences pr ON pr.user_id = u.id`;

const PRESENCE_KEY = (userId: string) => `presence:user:${userId}`;
const DAY = 86_400_000;

@Injectable()
export class ProfileService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly photos: PhotosService,
    private readonly risk: RiskService,
    private readonly features: FeaturesService,
    private readonly tiers: MatchSettingsService,
  ) {}

  /* --------------------------------- reads --------------------------------- */

  async getMine(userId: string): Promise<MyProfile> {
    const row = await this.load(userId);
    if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    const [base, completion, verification] = await Promise.all([
      this.toPublic(row, { owner: true, viewerId: userId }),
      refreshCompletion(this.pool, userId),
      this.verificationStates(userId),
    ]);
    return {
      ...base,
      dateOfBirth: row.date_of_birth.toISOString().slice(0, 10),
      completionPercent: completion.percent,
      missing: completion.missing,
      privacy: this.privacyOf(row),
      preferences: {
        interestedIn: row.interested_in,
        ageMin: row.age_min,
        ageMax: row.age_max,
        maxDistanceKm: row.max_distance_km,
      },
      hasLocation: row.has_location,
      verification,
    };
  }

  /** Exactly what other people would see (approved media only), even while paused. */
  async preview(userId: string): Promise<PublicProfile> {
    const row = await this.load(userId);
    if (!row) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    return this.toPublic(row, { owner: false, viewerId: userId });
  }

  /**
   * Another member's profile. Hidden when the account is not active, paused,
   * deleted or scheduled for deletion, when either person blocked the other,
   * and in incognito mode unless the owner reached out to the viewer first.
   */
  async getPublic(viewerId: string, targetId: string): Promise<PublicProfile> {
    if (viewerId === targetId) return this.preview(viewerId);
    const [profile] = await this.getManyPublic(viewerId, [targetId]);
    if (!profile) throw new AppError(404, 'PROFILE_UNAVAILABLE', 'This profile is not available.');
    return profile;
  }

  /**
   * Adds the viewer to the owner's visitor list (Discover). Skipped while
   * Discover is off, when the viewer is incognito or does not share visits.
   * Repeat visits within 30 minutes count once.
   */
  async recordVisit(viewerId: string, targetId: string): Promise<void> {
    if (viewerId === targetId || !(await this.features.enabled('discover.enabled'))) return;
    await this.pool.query(
      `INSERT INTO profile_visits (visitor_id, visited_id)
       SELECT $1, $2
        WHERE NOT EXISTS (SELECT 1 FROM user_preferences pr WHERE pr.user_id = $1 AND pr.incognito)
          AND NOT EXISTS (SELECT 1 FROM discover_settings ds WHERE ds.user_id = $1 AND NOT ds.share_visits)
       ON CONFLICT (visitor_id, visited_id) DO UPDATE
         SET last_visited_at = now(), visit_count = profile_visits.visit_count + 1
         WHERE profile_visits.last_visited_at < now() - interval '30 minutes'`,
      [viewerId, targetId],
    );
  }

  /**
   * Public profiles for several people in one query, in the order given.
   * People the viewer may not see are left out.
   */
  async getManyPublic(viewerId: string, targetIds: string[]): Promise<PublicProfile[]> {
    if (targetIds.length === 0) return [];
    const { rows } = await this.pool.query<ProfileRow>(
      `${PROFILE_SELECT}
        WHERE u.id = ANY($1::uuid[]) AND u.id <> $2
          AND u.status = 'active' AND u.deleted_at IS NULL AND NOT p.is_paused
          AND NOT EXISTS (SELECT 1 FROM account_deletion_requests d
                           WHERE d.user_id = u.id AND d.status = 'scheduled')
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $2 AND b.blocked_id = u.id)
                              OR (b.blocker_id = u.id AND b.blocked_id = $2))
          AND (NOT pr.incognito OR incognito_allows(u.id, $2))`,
      [targetIds, viewerId],
    );
    const byId = new Map(rows.map((r) => [r.user_id, r]));
    const ordered = targetIds.map((id) => byId.get(id)).filter((r): r is ProfileRow => !!r);
    return Promise.all(ordered.map((r) => this.toPublic(r, { owner: false, viewerId })));
  }

  /* -------------------------------- updates -------------------------------- */

  async update(userId: string, input: ProfileUpdateInput): Promise<MyProfile> {
    for (const field of ['bio', 'occupation', 'education', 'displayName', 'pronouns'] as const) {
      const value = input[field];
      if (typeof value === 'string' && containsContactInfo(value)) {
        throw new AppError(
          422,
          'CONTACT_INFO_NOT_ALLOWED',
          'Please keep contact details out of your profile.',
          {
            field,
          },
        );
      }
    }
    const columns: Record<string, unknown> = {};
    const map: [keyof ProfileUpdateInput, string][] = [
      ['displayName', 'display_name'],
      ['gender', 'gender'],
      ['pronouns', 'pronouns'],
      ['bio', 'bio'],
      ['countryCode', 'country_code'],
      ['city', 'city'],
      ['relationshipGoal', 'relationship_goal'],
      ['occupation', 'occupation'],
      ['education', 'education'],
      ['heightCm', 'height_cm'],
      ['languages', 'languages'],
    ];
    for (const [key, column] of map) if (input[key] !== undefined) columns[column] = input[key];
    if (input.languages) columns.languages = [...new Set(input.languages)];
    if (input.hobbies) {
      const seen = new Map<string, string>();
      for (const h of input.hobbies) if (!seen.has(h.toLowerCase())) seen.set(h.toLowerCase(), h);
      columns.hobbies = [...seen.values()];
    }

    await withTransaction(this.pool, async (tx) => {
      const keys = Object.keys(columns);
      if (keys.length > 0) {
        const sets = keys.map((c, i) => `${c} = $${i + 2}`).join(', ');
        await tx.query(
          `UPDATE profiles SET ${sets}, profile_updated_at = now() WHERE user_id = $1`,
          [userId, ...keys.map((k) => columns[k])],
        );
      }
      if (input.interests) {
        const { rows } = await tx.query<{ id: number; slug: string }>(
          'SELECT id, slug FROM interests WHERE slug = ANY($1::text[]) AND is_active',
          [input.interests],
        );
        if (rows.length !== new Set(input.interests).size)
          throw Errors.validation({ interests: 'Unknown interest' });
        await tx.query('DELETE FROM user_interests WHERE user_id = $1', [userId]);
        if (rows.length > 0) {
          await tx.query(
            'INSERT INTO user_interests (user_id, interest_id) SELECT $1, unnest($2::smallint[])',
            [userId, rows.map((r) => r.id)],
          );
        }
      }
      await refreshCompletion(tx, userId);
    });
    return this.getMine(userId);
  }

  async updatePreferences(userId: string, input: PreferencesUpdateInput): Promise<MyProfile> {
    const { rows } = await this.pool.query<{ age_min: number; age_max: number }>(
      'SELECT age_min, age_max FROM user_preferences WHERE user_id = $1',
      [userId],
    );
    const current = rows[0];
    if (!current) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    const ageMin = input.ageMin ?? current.age_min;
    const ageMax = input.ageMax ?? current.age_max;
    if (ageMin > ageMax)
      throw Errors.validation({ ageMax: 'Minimum age must not exceed maximum age' });
    await this.pool.query(
      `UPDATE user_preferences
          SET interested_in = coalesce($2, interested_in), age_min = $3, age_max = $4,
              max_distance_km = coalesce($5, max_distance_km)
        WHERE user_id = $1`,
      [userId, input.interestedIn ?? null, ageMin, ageMax, input.maxDistanceKm ?? null],
    );
    return this.getMine(userId);
  }

  async updatePrivacy(userId: string, input: PrivacyUpdateInput): Promise<PrivacySettings> {
    if (input.incognito === true) {
      const { limits } = await this.tiers.limitsOf(this.pool, userId);
      if (!limits.advancedPrivacy) {
        throw Errors.forbidden('PREMIUM_REQUIRED', 'Incognito mode is part of Minglo VIP.', {
          feature: 'incognito',
        });
      }
    }
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `UPDATE user_preferences
            SET show_in_discovery = coalesce($2, show_in_discovery),
                hide_distance = coalesce($3, hide_distance),
                hide_online_status = coalesce($4, hide_online_status),
                incognito = coalesce($5, incognito)
          WHERE user_id = $1`,
        [
          userId,
          input.showInDiscovery ?? null,
          input.hideDistance ?? null,
          input.hideOnlineStatus ?? null,
          input.incognito ?? null,
        ],
      );
      if (input.paused !== undefined) {
        await tx.query('UPDATE profiles SET is_paused = $2 WHERE user_id = $1', [
          userId,
          input.paused,
        ]);
      }
    });
    const row = await this.load(userId);
    return this.privacyOf(row!);
  }

  /** Stores the device location server-side. It is never returned to anyone. */
  async updateLocation(userId: string, input: LocationUpdateInput): Promise<{ ok: true }> {
    await this.risk.enforce(`location:${userId}`, 30, 3600, 'LOCATION_RATE_LIMITED');
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `INSERT INTO user_locations (user_id, location, country_code, city, updated_at)
         VALUES ($1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4, $5, now())
         ON CONFLICT (user_id) DO UPDATE
           SET location = EXCLUDED.location, country_code = EXCLUDED.country_code,
               city = EXCLUDED.city, updated_at = now()`,
        [userId, input.latitude, input.longitude, input.countryCode, input.city ?? null],
      );
      if (input.city) {
        await tx.query('UPDATE profiles SET city = $2 WHERE user_id = $1 AND city IS NULL', [
          userId,
          input.city,
        ]);
      }
      await refreshCompletion(tx, userId);
    });
    return { ok: true };
  }

  async clearLocation(userId: string) {
    await this.pool.query('DELETE FROM user_locations WHERE user_id = $1', [userId]);
    await refreshCompletion(this.pool, userId);
  }

  async setPrompts(userId: string, input: PromptAnswersInput): Promise<MyProfile> {
    for (const a of input.answers) {
      if (containsContactInfo(a.answer)) {
        throw new AppError(
          422,
          'CONTACT_INFO_NOT_ALLOWED',
          'Please keep contact details out of your profile.',
          {
            field: 'prompts',
          },
        );
      }
    }
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ id: number; slug: string }>(
        'SELECT id, slug FROM profile_prompts WHERE slug = ANY($1::text[]) AND is_active',
        [input.answers.map((a) => a.prompt)],
      );
      const ids = new Map(rows.map((r) => [r.slug, r.id]));
      if (ids.size !== input.answers.length) throw Errors.validation({ answers: 'Unknown prompt' });
      await tx.query('DELETE FROM profile_prompt_answers WHERE user_id = $1', [userId]);
      for (const [i, a] of input.answers.entries()) {
        await tx.query(
          'INSERT INTO profile_prompt_answers (user_id, prompt_id, position, answer) VALUES ($1, $2, $3, $4)',
          [userId, ids.get(a.prompt), i, a.answer],
        );
      }
      await refreshCompletion(tx, userId);
    });
    return this.getMine(userId);
  }

  async listPrompts(): Promise<string[]> {
    const { rows } = await this.pool.query<{ slug: string }>(
      'SELECT slug FROM profile_prompts WHERE is_active ORDER BY id',
    );
    return rows.map((r) => r.slug);
  }

  async listInterests(): Promise<{ slug: string; category: string }[]> {
    const { rows } = await this.pool.query<{ slug: string; category: string }>(
      'SELECT slug, category FROM interests WHERE is_active ORDER BY category, slug',
    );
    return rows;
  }

  /* ------------------------------ share links ------------------------------ */

  async shareLink(userId: string): Promise<ShareLink> {
    const { rows } = await this.pool.query<{ code: string }>(
      `WITH existing AS (SELECT code FROM profile_share_links WHERE user_id = $1 AND revoked_at IS NULL),
            inserted AS (
              INSERT INTO profile_share_links (code, user_id)
              SELECT $2, $1 WHERE NOT EXISTS (SELECT 1 FROM existing)
              ON CONFLICT DO NOTHING RETURNING code)
       SELECT code FROM existing UNION ALL SELECT code FROM inserted`,
      [userId, randomToken(12)],
    );
    const code = rows[0]?.code;
    if (!code) throw new AppError(409, 'TRY_AGAIN', 'Please try again.');
    return { code, url: `${this.env.SHARE_LINK_BASE_URL}?p=${encodeURIComponent(code)}` };
  }

  async revokeShareLink(userId: string): Promise<void> {
    await this.pool.query(
      'UPDATE profile_share_links SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
  }

  /** Opening a share link needs a signed-in member; nothing is public on the web. */
  async resolveShareLink(viewerId: string, code: string): Promise<PublicProfile> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      'SELECT user_id FROM profile_share_links WHERE code = $1 AND revoked_at IS NULL',
      [code],
    );
    if (!rows[0]) throw new AppError(404, 'PROFILE_UNAVAILABLE', 'This profile is not available.');
    return this.getPublic(viewerId, rows[0].user_id);
  }

  /* -------------------------------- helpers -------------------------------- */

  private async load(userId: string): Promise<ProfileRow | null> {
    const { rows } = await this.pool.query<ProfileRow>(`${PROFILE_SELECT} WHERE u.id = $1`, [
      userId,
    ]);
    return rows[0] ?? null;
  }

  private privacyOf(row: ProfileRow): PrivacySettings {
    return {
      showInDiscovery: row.show_in_discovery,
      hideDistance: row.hide_distance,
      hideOnlineStatus: row.hide_online_status,
      incognito: row.incognito,
      paused: row.is_paused,
    };
  }

  private async toPublic(
    row: ProfileRow,
    opts: { owner: boolean; viewerId: string },
  ): Promise<PublicProfile> {
    const [photos, introVideo, activity, distance] = await Promise.all([
      opts.owner ? this.photos.listOwn(row.user_id) : this.photos.listPublic(row.user_id),
      this.photos.video(row.user_id, opts.owner),
      this.activityOf(row),
      opts.viewerId === row.user_id || row.hide_distance
        ? null
        : this.distance(opts.viewerId, row.user_id),
    ]);
    return {
      userId: row.user_id,
      displayName: row.display_name,
      age: calculateAge(row.date_of_birth),
      gender: row.gender,
      pronouns: row.pronouns,
      bio: row.bio,
      countryCode: row.country_code,
      city: row.city,
      relationshipGoal: row.relationship_goal,
      occupation: row.occupation,
      education: row.education,
      heightCm: row.height_cm,
      languages: row.languages,
      interests: row.interests,
      hobbies: row.hobbies,
      prompts: row.prompts,
      photos,
      introVideo,
      verified: row.is_verified,
      activity,
      distance,
    };
  }

  private async activityOf(row: ProfileRow): Promise<ActivityStatus> {
    if (row.hide_online_status) return 'hidden';
    const online = await this.redis.exists(PRESENCE_KEY(row.user_id)).catch(() => 0);
    if (online) return 'online';
    const last = row.last_active_at?.getTime();
    if (!last) return 'inactive';
    const age = Date.now() - last;
    if (age < DAY) return 'active_today';
    if (age < 7 * DAY) return 'active_this_week';
    return 'inactive';
  }

  private async distance(viewerId: string, targetId: string): Promise<PublicProfile['distance']> {
    const { rows } = await this.pool.query<{ km: number }>(
      `SELECT ST_Distance(a.location, b.location) / 1000 AS km
         FROM user_locations a, user_locations b WHERE a.user_id = $1 AND b.user_id = $2`,
      [viewerId, targetId],
    );
    if (!rows[0]) return null;
    const bucketKm = bucketDistanceKm(Number(rows[0].km));
    return { bucketKm, label: bucketKm <= 1 ? '< 1 km' : `~${bucketKm} km` };
  }

  private async verificationStates(userId: string): Promise<MyProfile['verification']> {
    const { rows } = await this.pool.query<{ kind: 'selfie' | 'identity'; status: string }>(
      `SELECT DISTINCT ON (kind) kind, status FROM verification_requests
        WHERE user_id = $1 AND status <> 'cancelled' ORDER BY kind, created_at DESC`,
      [userId],
    );
    const state = (kind: 'selfie' | 'identity'): VerificationState =>
      (rows.find((r) => r.kind === kind)?.status as VerificationState | undefined) ?? 'none';
    const identityEnabled = await this.features.enabled('verification.identity');
    return {
      selfie: state('selfie'),
      identity: identityEnabled ? state('identity') : 'unavailable',
    };
  }
}
