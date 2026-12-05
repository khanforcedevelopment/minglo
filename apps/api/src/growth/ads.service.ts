import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import type { AdsConfig } from '@minglo/types';
import { AppError } from '../common/app-error';
import { LOGGER, PG_POOL } from '../infra/tokens';
import { MatchSettingsService } from '../match/settings.service';
import { FeaturesService } from '../profiles/features.service';
import { ADMOB_KEYS, type AdmobKeySource, verifySsv } from './admob';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADS_CONSENT_VERSION = 'ads-2026-12';

interface AdSettings {
  nativeEvery: number;
  interstitialMinSeconds: number;
  interstitialPerSession: number;
  interstitialAfterActions: number;
  rewardedPerDay: number;
  rewardedReward: { kind: 'super_like' | 'none'; amount: number };
}

const DEFAULTS: AdSettings = {
  nativeEvery: 8,
  interstitialMinSeconds: 240,
  interstitialPerSession: 3,
  interstitialAfterActions: 12,
  rewardedPerDay: 5,
  rewardedReward: { kind: 'super_like', amount: 1 },
};

export function readAdSettings(raw: unknown): AdSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (k: keyof AdSettings, min: number, max: number) => {
    const v = src[k];
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, Math.floor(v)))
      : (DEFAULTS[k] as number);
  };
  const r = (src.rewardedReward ?? {}) as Record<string, unknown>;
  return {
    // Never more often than every 4 cards, never an interstitial within a minute of the last.
    nativeEvery: num('nativeEvery', 4, 100),
    interstitialMinSeconds: num('interstitialMinSeconds', 60, 86_400),
    interstitialPerSession: num('interstitialPerSession', 0, 10),
    interstitialAfterActions: num('interstitialAfterActions', 3, 1000),
    rewardedPerDay: num('rewardedPerDay', 0, 50),
    rewardedReward: {
      kind: r.kind === 'super_like' ? 'super_like' : 'none',
      amount: typeof r.amount === 'number' && r.amount >= 0 ? Math.min(5, Math.floor(r.amount)) : 1,
    },
  };
}

/**
 * Ads: whether and how often this member may see them, their personalised-ads
 * choice, and rewards for rewarded videos, which are paid only from AdMob's
 * signed server-to-server callback (the app cannot claim a reward itself).
 */
@Injectable()
export class AdsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ADMOB_KEYS) private readonly keys: AdmobKeySource,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly features: FeaturesService,
    private readonly tiers: MatchSettingsService,
  ) {}

  private async settings(): Promise<AdSettings> {
    const { rows } = await this.pool.query<{ value: unknown }>(
      `SELECT value FROM app_settings WHERE key = 'ads.config'`,
    );
    return readAdSettings(rows[0]?.value);
  }

  async config(userId: string): Promise<AdsConfig> {
    const [on, interstitialOn, rewardedOn, s, limits, today] = await Promise.all([
      this.features.enabled('ads.enabled'),
      this.features.enabled('ads.interstitial'),
      this.features.enabled('ads.rewarded'),
      this.settings(),
      this.tiers.limitsOf(this.pool, userId),
      this.rewardsToday(userId),
    ]);
    const adFree = limits.limits.adFree;
    const enabled = on && !adFree;
    return {
      enabled,
      adFree,
      nativeEvery: s.nativeEvery,
      interstitial: {
        available: enabled && interstitialOn && s.interstitialPerSession > 0,
        minSeconds: s.interstitialMinSeconds,
        perSession: s.interstitialPerSession,
        afterActions: s.interstitialAfterActions,
      },
      // Rewarded videos are opt-in, so premium members may still choose them.
      rewarded: {
        available: on && rewardedOn && s.rewardedReward.kind !== 'none',
        remainingToday: Math.max(0, s.rewardedPerDay - today),
        reward: s.rewardedReward,
      },
    };
  }

  private async rewardsToday(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM ad_rewards
        WHERE user_id = $1 AND amount > 0 AND created_at >= date_trunc('day', now())`,
      [userId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Records the personalised-ads choice from the consent form (append-only). */
  async consent(userId: string, personalized: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO consent_records (user_id, consent_type, document_version, granted)
       VALUES ($1, 'ads_personalization', $2, $3)`,
      [userId, ADS_CONSENT_VERSION, personalized],
    );
  }

  /**
   * AdMob SSV callback. A bad signature is refused; a verified callback is
   * always acknowledged (so AdMob stops retrying) but pays only once per
   * transaction, only to an active member, and only up to the daily cap.
   */
  async ssv(rawQuery: string): Promise<{ outcome: string }> {
    const reward = await verifySsv(rawQuery, this.keys);
    if (!reward) throw new AppError(401, 'SSV_INVALID', 'Signature check failed.');
    const userId = reward.userId && UUID_RE.test(reward.userId) ? reward.userId : null;
    if (!userId) return { outcome: 'no_user' };
    const [on, rewardedOn, s] = await Promise.all([
      this.features.enabled('ads.enabled'),
      this.features.enabled('ads.rewarded'),
      this.settings(),
    ]);
    const outcome = await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`adreward:${userId}`]);
      const user = await tx.query<{ status: string }>(
        'SELECT status FROM users WHERE id = $1 AND deleted_at IS NULL',
        [userId],
      );
      if (user.rows[0]?.status !== 'active') return 'inactive_user';
      const seen = await tx.query('SELECT 1 FROM ad_rewards WHERE transaction_id = $1', [
        reward.transactionId,
      ]);
      if (seen.rowCount) return 'duplicate';
      const today = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM ad_rewards
          WHERE user_id = $1 AND amount > 0 AND created_at >= date_trunc('day', now())`,
        [userId],
      );
      const pay =
        on &&
        rewardedOn &&
        s.rewardedReward.kind === 'super_like' &&
        s.rewardedReward.amount > 0 &&
        Number(today.rows[0]?.n ?? 0) < s.rewardedPerDay;
      await tx.query(
        `INSERT INTO ad_rewards (transaction_id, user_id, ad_unit, reward_kind, amount)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          reward.transactionId,
          userId,
          reward.adUnit.slice(0, 100),
          pay ? 'super_like' : 'none',
          pay ? s.rewardedReward.amount : 0,
        ],
      );
      if (!pay) return 'not_paid';
      await tx.query(
        `INSERT INTO consumable_credits (user_id, kind, remaining) VALUES ($1, 'super_like', $2)
         ON CONFLICT (user_id, kind) DO UPDATE
           SET remaining = consumable_credits.remaining + EXCLUDED.remaining, updated_at = now()`,
        [userId, s.rewardedReward.amount],
      );
      return 'rewarded';
    });
    this.logger.info({ outcome, adUnit: reward.adUnit }, 'admob ssv');
    return { outcome };
  }
}
