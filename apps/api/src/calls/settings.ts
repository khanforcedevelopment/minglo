import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { PG_POOL } from '../infra/tokens';

export interface CallsConfig {
  /** Countries where calling passed compliance review; empty means nowhere. */
  allowedCountries: string[];
  perDay: number;
  perHourToSamePerson: number;
  maxMinutes: number;
  ringSeconds: number;
}

const CACHE_MS = 60_000;

/** Call limits and the country allow-list from `app_settings`, cached for a minute. */
@Injectable()
export class CallsConfigService {
  private cache: { at: number; value: CallsConfig } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(): Promise<CallsConfig> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings WHERE key LIKE 'calls.%'`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number) => {
      const v = s.get(key);
      return typeof v === 'number' && v > 0 ? v : fallback;
    };
    const countries = s.get('calls.allowedCountries');
    const value: CallsConfig = {
      allowedCountries: Array.isArray(countries)
        ? countries.filter((c): c is string => typeof c === 'string' && /^[A-Z]{2}$/.test(c))
        : [],
      perDay: num('calls.perDay', 30),
      perHourToSamePerson: num('calls.perHourToSamePerson', 6),
      maxMinutes: num('calls.maxMinutes', 120),
      ringSeconds: num('calls.ringSeconds', 45),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate(): void {
    this.cache = null;
  }
}
