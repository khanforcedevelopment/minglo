import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { PG_POOL } from '../infra/tokens';

export interface MessagingConfig {
  perMinute: number;
  perDay: number;
  duplicateLimit: number;
}

const CACHE_MS = 60_000;

/** Messaging limits from `app_settings`, cached for a minute. */
@Injectable()
export class MessagingConfigService {
  private cache: { at: number; value: MessagingConfig } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(): Promise<MessagingConfig> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const { rows } = await this.pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM app_settings WHERE key LIKE 'messaging.%'`,
    );
    const s = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number) => {
      const v = s.get(key);
      return typeof v === 'number' && v > 0 ? v : fallback;
    };
    const value: MessagingConfig = {
      perMinute: num('messaging.perMinute', 30),
      perDay: num('messaging.perDay', 2000),
      duplicateLimit: num('messaging.duplicateLimit', 5),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate(): void {
    this.cache = null;
  }
}
