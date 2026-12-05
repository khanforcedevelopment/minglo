import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type {
  Announcement,
  NotificationPreferences,
  ReferralSummary,
  WelcomeRewardResult,
} from '@minglo/types';
import type {
  AnalyticsBatchInput,
  ClaimReferralInput,
  NotificationPreferencesInput,
} from '@minglo/validation';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { AppError } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { FeaturesService } from '../profiles/features.service';

/** No 0/O or 1/I, so codes can be read aloud and typed from a screenshot. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
/** Accounts this young count as "new" for announcements. */
const NEW_MEMBER_DAYS = 14;

export interface ReferralRules {
  referrerPoints: number;
  referredPoints: number;
  qualifyAfterHours: number;
  expireAfterDays: number;
  claimWithinDays: number;
  maxPerDay: number;
  maxPerMonth: number;
  requireVerifiedContact: boolean;
  minProfileCompletion: number;
}

export const DEFAULT_REFERRAL_RULES: ReferralRules = {
  referrerPoints: 50,
  referredPoints: 20,
  qualifyAfterHours: 24,
  expireAfterDays: 14,
  claimWithinDays: 7,
  maxPerDay: 5,
  maxPerMonth: 30,
  requireVerifiedContact: true,
  minProfileCompletion: 60,
};

export const DEFAULT_PREFERENCES: NotificationPreferences = {
  messages: true,
  matches: true,
  calls: true,
  gifts: true,
  social: true,
  live: true,
  rewards: true,
  marketing: false,
};

const PREF_KEYS = Object.keys(DEFAULT_PREFERENCES) as (keyof NotificationPreferences)[];

/** Reads a settings object, keeping only numbers and booleans of the expected type. */
export function readRules(raw: unknown): ReferralRules {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_REFERRAL_RULES };
  for (const key of Object.keys(out) as (keyof ReferralRules)[]) {
    const v = src[key];
    if (typeof out[key] === 'number' && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      (out as Record<string, unknown>)[key] = Math.floor(v);
    } else if (typeof out[key] === 'boolean' && typeof v === 'boolean') {
      (out as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}

export function newReferralCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * Growth features: referral codes and invite links, the welcome reward,
 * in-app announcements and campaigns, push preferences and onboarding
 * analytics. Every reward is non-cash points; nothing here creates coins.
 */
@Injectable()
export class GrowthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly features: FeaturesService,
    private readonly tiers: MatchSettingsService,
  ) {}

  /* ------------------------------- referrals ------------------------------ */

  async referral(userId: string): Promise<ReferralSummary> {
    const available = await this.features.enabled('growth.referrals');
    const [rules, base] = await Promise.all([this.rules(), this.inviteBase()]);
    const code = available ? await this.ensureCode(userId) : await this.existingCode(userId);
    const [stats, claim] = await Promise.all([
      this.pool.query<{ invited: string; pending: string; rewarded: string; points: string }>(
        `SELECT count(*) AS invited,
                count(*) FILTER (WHERE status = 'pending') AS pending,
                count(*) FILTER (WHERE status = 'rewarded') AS rewarded,
                coalesce(sum(referrer_points), 0) AS points
           FROM referrals WHERE referrer_id = $1`,
        [userId],
      ),
      this.claimable(this.pool, userId, rules),
    ]);
    const s = stats.rows[0];
    return {
      available,
      code,
      link: code ? `${base}${code}` : null,
      invited: Number(s?.invited ?? 0),
      pending: Number(s?.pending ?? 0),
      rewarded: Number(s?.rewarded ?? 0),
      pointsEarned: Number(s?.points ?? 0),
      rewards: { referrerPoints: rules.referrerPoints, referredPoints: rules.referredPoints },
      canClaim: available && claim === null,
    };
  }

  /**
   * Records that this new account was invited. Nothing is paid now: the worker
   * qualifies or rejects the referral later. Shared-device sign-ups are
   * recorded as rejected without telling the person why.
   */
  async claim(userId: string, input: ClaimReferralInput): Promise<ReferralSummary> {
    await this.features.require('growth.referrals');
    const rules = await this.rules();
    await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`referral:${userId}`]);
      const blocked = await this.claimable(tx, userId, rules);
      if (blocked) throw blocked;
      const owner = await tx.query<{ user_id: string; status: string }>(
        `SELECT c.user_id, u.status FROM referral_codes c JOIN users u ON u.id = c.user_id
          WHERE c.code = $1 AND u.deleted_at IS NULL`,
        [input.code],
      );
      const referrer = owner.rows[0];
      if (!referrer || referrer.status !== 'active') {
        throw new AppError(404, 'REFERRAL_INVALID', 'That invite code is not valid.');
      }
      if (referrer.user_id === userId) {
        throw new AppError(409, 'REFERRAL_SELF', 'You cannot use your own invite code.');
      }
      // A pair cannot invite each other.
      const cycle = await tx.query(
        'SELECT 1 FROM referrals WHERE referrer_id = $1 AND referred_id = $2',
        [userId, referrer.user_id],
      );
      if (cycle.rowCount) {
        throw new AppError(404, 'REFERRAL_INVALID', 'That invite code is not valid.');
      }
      const sameDevice = await tx.query(
        `SELECT 1 FROM user_devices a JOIN user_devices b ON b.installation_hash = a.installation_hash
          WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1`,
        [userId, referrer.user_id],
      );
      const rejected = sameDevice.rowCount ? 'same_device' : null;
      await tx.query(
        `INSERT INTO referrals (referrer_id, referred_id, code, source, status, reject_reason, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          referrer.user_id,
          userId,
          input.code,
          input.source,
          rejected ? 'rejected' : 'pending',
          rejected,
          rejected ? new Date() : null,
        ],
      );
      await insertOutboxEvent(tx, {
        aggregateType: 'referral',
        aggregateId: userId,
        eventType: 'referral.claimed',
        payload: { referrerId: referrer.user_id, referredId: userId, source: input.source },
      });
    });
    return this.referral(userId);
  }

  /** Why this account cannot claim a code (null when it can). */
  private async claimable(
    db: Queryable,
    userId: string,
    rules: ReferralRules,
  ): Promise<AppError | null> {
    const { rows } = await db.query<{ young: boolean; claimed: boolean }>(
      `SELECT u.created_at > now() - make_interval(days => $2) AS young,
              EXISTS (SELECT 1 FROM referrals WHERE referred_id = u.id) AS claimed
         FROM users u WHERE u.id = $1`,
      [userId, rules.claimWithinDays],
    );
    const r = rows[0];
    if (r?.claimed) {
      return new AppError(409, 'REFERRAL_ALREADY_CLAIMED', 'You already used an invite code.');
    }
    if (!r?.young) {
      return new AppError(
        409,
        'REFERRAL_TOO_LATE',
        'Invite codes can only be used by new accounts.',
      );
    }
    return null;
  }

  private async existingCode(userId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ code: string }>(
      'SELECT code FROM referral_codes WHERE user_id = $1',
      [userId],
    );
    return rows[0]?.code ?? null;
  }

  private async ensureCode(userId: string): Promise<string> {
    const existing = await this.existingCode(userId);
    if (existing) return existing;
    for (let i = 0; i < 5; i += 1) {
      const { rows } = await this.pool.query<{ code: string }>(
        `INSERT INTO referral_codes (user_id, code) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING code`,
        [userId, newReferralCode()],
      );
      if (rows[0]) return rows[0].code;
      // Lost a race for this user, or the code was taken: read again or retry.
      const again = await this.existingCode(userId);
      if (again) return again;
    }
    throw new AppError(503, 'REFERRAL_CODE_UNAVAILABLE', 'Please try again.');
  }

  async rules(): Promise<ReferralRules> {
    const { rows } = await this.pool.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'growth.referral'`,
    );
    return readRules(rows[0]?.value);
  }

  private async inviteBase(): Promise<string> {
    const { rows } = await this.pool.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'growth.inviteBaseUrl'`,
    );
    const v = rows[0]?.value;
    return typeof v === 'string' && /^https:\/\/[^\s]+\/$/.test(v)
      ? v
      : 'https://minglo.example/i/';
  }

  /* ---------------------------- welcome reward ---------------------------- */

  async welcome(userId: string): Promise<WelcomeRewardResult> {
    await this.features.require('growth.welcomeReward');
    const { rows: setting } = await this.pool.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'growth.welcomePoints'`,
    );
    const v = setting[0]?.value;
    const points = typeof v === 'number' && v >= 0 ? Math.floor(v) : 25;
    return withTransaction(this.pool, async (tx) => {
      const user = await tx.query<{ status: string; is_synthetic: boolean }>(
        'SELECT status, is_synthetic FROM users WHERE id = $1',
        [userId],
      );
      if (user.rows[0]?.status !== 'active') {
        throw new AppError(403, 'ACCOUNT_NOT_ACTIVE', 'Verify your account first.');
      }
      const ins = await tx.query<{ points: number }>(
        `INSERT INTO welcome_rewards (user_id, points) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING points`,
        [userId, points],
      );
      if (!ins.rows[0]) {
        const prev = await tx.query<{ points: number }>(
          'SELECT points FROM welcome_rewards WHERE user_id = $1',
          [userId],
        );
        return { points: prev.rows[0]?.points ?? 0, alreadyClaimed: true };
      }
      if (points > 0) {
        await tx.query(
          `INSERT INTO reward_ledger (user_id, points, reason) VALUES ($1, $2, 'welcome')`,
          [userId, points],
        );
      }
      return { points, alreadyClaimed: false };
    });
  }

  /* ------------------------ announcements, campaigns ---------------------- */

  async announcements(userId: string): Promise<Announcement[]> {
    if (!(await this.features.enabled('growth.announcements'))) return [];
    const [tier, who] = await Promise.all([
      this.tiers.tierOf(this.pool, userId),
      this.pool.query<{ young: boolean; locale: string | null; country: string | null }>(
        `SELECT u.created_at > now() - make_interval(days => $2) AS young,
                split_part(pr.locale, '-', 1) AS locale, p.country_code AS country
           FROM users u
           LEFT JOIN user_preferences pr ON pr.user_id = u.id
           LEFT JOIN profiles p ON p.user_id = u.id
          WHERE u.id = $1`,
        [userId, NEW_MEMBER_DAYS],
      ),
    ]);
    const me = who.rows[0];
    const audiences = ['all', tier === 'free' ? 'free' : 'paid', ...(me?.young ? ['new'] : [])];
    const { rows } = await this.pool.query<{
      id: string;
      kind: Announcement['kind'];
      title: string;
      body: string;
      action_path: string | null;
      action_label: string | null;
      starts_at: Date;
      ends_at: Date | null;
    }>(
      `SELECT a.id, a.kind, a.title, a.body, a.action_path, a.action_label, a.starts_at, a.ends_at
         FROM announcements a
        WHERE a.is_active AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
          AND a.audience = ANY($2::text[])
          AND (a.locale IS NULL OR a.locale = $3)
          AND (cardinality(a.countries) = 0 OR $4::text = ANY(a.countries))
          AND NOT EXISTS (SELECT 1 FROM announcement_dismissals d
                           WHERE d.user_id = $1 AND d.announcement_id = a.id)
        ORDER BY a.priority DESC, a.starts_at DESC
        LIMIT 5`,
      [userId, audiences, me?.locale ?? 'en', me?.country ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      body: r.body,
      actionPath: r.action_path,
      actionLabel: r.action_label,
      startsAt: r.starts_at.toISOString(),
      endsAt: r.ends_at?.toISOString() ?? null,
    }));
  }

  async dismiss(userId: string, announcementId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO announcement_dismissals (user_id, announcement_id)
       SELECT $1, id FROM announcements WHERE id = $2
       ON CONFLICT DO NOTHING`,
      [userId, announcementId],
    );
  }

  /* -------------------------- push preferences ---------------------------- */

  async preferences(userId: string): Promise<NotificationPreferences> {
    const { rows } = await this.pool.query<NotificationPreferences>(
      `SELECT ${PREF_KEYS.join(', ')} FROM notification_preferences WHERE user_id = $1`,
      [userId],
    );
    return { ...DEFAULT_PREFERENCES, ...(rows[0] ?? {}) };
  }

  async updatePreferences(
    userId: string,
    input: NotificationPreferencesInput,
  ): Promise<NotificationPreferences> {
    const next = { ...(await this.preferences(userId)), ...input };
    await this.pool.query(
      `INSERT INTO notification_preferences (user_id, ${PREF_KEYS.join(', ')})
       VALUES ($1, ${PREF_KEYS.map((_, i) => `$${i + 2}`).join(', ')})
       ON CONFLICT (user_id) DO UPDATE SET
         ${PREF_KEYS.map((k) => `${k} = EXCLUDED.${k}`).join(', ')}, updated_at = now()`,
      [userId, ...PREF_KEYS.map((k) => next[k])],
    );
    return next;
  }

  /* ------------------------- onboarding analytics ------------------------- */

  /**
   * Stores whitelisted onboarding events. Synthetic accounts are skipped, and
   * events too far in the past or future are dropped.
   */
  async track(userId: string | null, input: AnalyticsBatchInput): Promise<{ accepted: number }> {
    if (!(await this.features.enabled('analytics.onboarding'))) return { accepted: 0 };
    if (userId) {
      const u = await this.pool.query<{ is_synthetic: boolean }>(
        'SELECT is_synthetic FROM users WHERE id = $1',
        [userId],
      );
      if (u.rows[0]?.is_synthetic !== false) return { accepted: 0 };
    }
    const now = Date.now();
    const events = input.events.filter((e) => {
      const t = Date.parse(e.occurredAt);
      return t > now - 7 * 86_400_000 && t < now + 300_000;
    });
    if (events.length === 0) return { accepted: 0 };
    await this.pool.query(
      `INSERT INTO analytics_events (user_id, anonymous_id, name, properties, platform, app_version, occurred_at)
       SELECT $1, $2, e.name, e.properties, $3, $4, e.occurred_at
         FROM jsonb_to_recordset($5::jsonb) AS e(name text, properties jsonb, occurred_at timestamptz)`,
      [
        userId,
        input.anonymousId,
        input.platform ?? null,
        input.appVersion ?? null,
        JSON.stringify(
          events.map((e) => ({
            name: e.name,
            properties: e.properties,
            occurred_at: e.occurredAt,
          })),
        ),
      ],
    );
    return { accepted: events.length };
  }
}
