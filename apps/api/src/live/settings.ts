import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { PG_POOL } from '../infra/tokens';

export interface LiveConfig {
  /** Countries where live passed safety, moderation and compliance review; empty means nowhere. */
  allowedCountries: string[];
  hostRequiresVerification: boolean;
  hostMinAccountDays: number;
  maxGuests: number;
  maxMinutes: number;
  maxConcurrentStreams: number;
  commentsPerMinute: number;
  reportsToEscalate: number;
  monthlyBudgetMinutes: number;
  stopAtBudget: boolean;
}

const CACHE_MS = 60_000;

/** Live limits and the country allow-list from `app_settings`, cached for a minute. */
@Injectable()
export class LiveConfigService {
  private cache: { at: number; value: LiveConfig } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(): Promise<LiveConfig> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings WHERE key LIKE 'live.%'`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number, min = 1) => {
      const v = s.get(key);
      return typeof v === 'number' && Number.isFinite(v) && v >= min ? v : fallback;
    };
    const bool = (key: string, fallback: boolean) => {
      const v = s.get(key);
      return typeof v === 'boolean' ? v : fallback;
    };
    const countries = s.get('live.allowedCountries');
    const value: LiveConfig = {
      allowedCountries: Array.isArray(countries)
        ? countries.filter((c): c is string => typeof c === 'string' && /^[A-Z]{2}$/.test(c))
        : [],
      hostRequiresVerification: bool('live.hostRequiresVerification', true),
      hostMinAccountDays: num('live.hostMinAccountDays', 7, 0),
      maxGuests: Math.min(num('live.maxGuests', 3, 0), 8),
      maxMinutes: num('live.maxMinutes', 240),
      maxConcurrentStreams: num('live.maxConcurrentStreams', 50),
      commentsPerMinute: num('live.commentsPerMinute', 10),
      reportsToEscalate: num('live.reportsToEscalate', 3),
      monthlyBudgetMinutes: num('live.monthlyBudgetMinutes', 0, 0),
      stopAtBudget: bool('live.stopAtBudget', true),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate(): void {
    this.cache = null;
  }
}
