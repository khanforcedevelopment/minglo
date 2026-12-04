import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { PG_POOL } from '../infra/tokens';

export interface SocialConfig {
  fanoutMaxFollowers: number;
  postsPerHour: number;
  autoHideReports: number;
}

const CACHE_MS = 60_000;

/** Social limits from `app_settings`, cached for a minute. */
@Injectable()
export class SocialSettingsService {
  private cache: { at: number; value: SocialConfig } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(): Promise<SocialConfig> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings WHERE key LIKE 'social.%'`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number) => {
      const v = s.get(key);
      return typeof v === 'number' && v > 0 ? v : fallback;
    };
    const value: SocialConfig = {
      fanoutMaxFollowers: num('social.fanoutMaxFollowers', 5000),
      postsPerHour: num('social.postsPerHour', 20),
      autoHideReports: num('social.autoHideReports', 5),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate(): void {
    this.cache = null;
  }
}
