import { Inject, Injectable } from '@nestjs/common';
import { type TierLimits, defaultTierLimits } from '@minglo/config';
import type { Pool } from '@minglo/database';
import type { MembershipTier } from '@minglo/types';
import type { Queryable } from '../auth/db';
import { PG_POOL } from '../infra/tokens';

export interface MatchSettings {
  tiers: Record<MembershipTier, TierLimits>;
  boostMinutes: number;
  passResurfaceDays: number;
  friendRequestsPerDay: number;
  discoverCacheSeconds: number;
  newMemberDays: number;
}

const CACHE_MS = 60_000;

/** Paid tiers whose members are ranked a little higher in Match. */
export function priorityTiers(tiers: Record<MembershipTier, TierLimits>): string[] {
  return (Object.keys(tiers) as MembershipTier[]).filter(
    (t) => t !== 'free' && tiers[t].priorityDiscovery,
  );
}

/**
 * Match and Discover limits and entitlements. Tier limits default to `@minglo/config` and
 * can be overridden per tier in `app_settings` (`limits.tiers`), so daily
 * limits are configurable without a release.
 */
@Injectable()
export class MatchSettingsService {
  private cache: { at: number; value: MatchSettings } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async settings(): Promise<MatchSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings
        WHERE key IN ('limits.tiers', 'limits.free.dailyLikes', 'limits.messageRequestsPerDay',
                      'match.boostMinutes', 'match.passResurfaceDays', 'discover.friendRequestsPerDay',
                      'discover.cacheSeconds', 'discover.newMemberDays')`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const tiers = structuredClone(defaultTierLimits);
    // Older single setting first; the per-tier override below wins.
    const freeLikes = s.get('limits.free.dailyLikes');
    if (typeof freeLikes === 'number' && freeLikes >= 0) tiers.free.dailyLikes = freeLikes;
    const freeRequests = s.get('limits.messageRequestsPerDay');
    if (typeof freeRequests === 'number' && freeRequests >= 0) {
      tiers.free.dailyMessageRequests = freeRequests;
    }
    const override = s.get('limits.tiers');
    if (override && typeof override === 'object') {
      for (const tier of Object.keys(tiers) as MembershipTier[]) {
        const patch = (override as Record<string, Partial<TierLimits>>)[tier];
        if (patch && typeof patch === 'object') Object.assign(tiers[tier], patch);
      }
    }
    const num = (key: string, fallback: number) => {
      const v = s.get(key);
      return typeof v === 'number' && v > 0 ? v : fallback;
    };
    const value: MatchSettings = {
      tiers,
      boostMinutes: num('match.boostMinutes', 30),
      passResurfaceDays: num('match.passResurfaceDays', 30),
      friendRequestsPerDay: num('discover.friendRequestsPerDay', 30),
      discoverCacheSeconds: num('discover.cacheSeconds', 60),
      newMemberDays: num('discover.newMemberDays', 30),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  /** Clears the in-memory cache (tests and admin changes). */
  invalidate(): void {
    this.cache = null;
  }

  /** Highest active membership tier; no grant means Minglo Free. */
  async tierOf(db: Queryable, userId: string): Promise<MembershipTier> {
    const { rows } = await db.query<{ tier: MembershipTier }>(
      `SELECT tier FROM membership_grants
        WHERE user_id = $1 AND revoked_at IS NULL AND starts_at <= now()
          AND (ends_at IS NULL OR ends_at > now())
        ORDER BY CASE tier WHEN 'vip' THEN 3 WHEN 'gold' THEN 2 ELSE 1 END DESC LIMIT 1`,
      [userId],
    );
    return rows[0]?.tier ?? 'free';
  }

  async limitsOf(
    db: Queryable,
    userId: string,
  ): Promise<{ tier: MembershipTier; limits: TierLimits }> {
    const [tier, settings] = await Promise.all([this.tierOf(db, userId), this.settings()]);
    return { tier, limits: settings.tiers[tier] };
  }
}
