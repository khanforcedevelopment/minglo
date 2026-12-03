import { Inject, Injectable } from '@nestjs/common';
import { brand } from '@minglo/config';
import type { Pool } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import type { PublicAppConfig } from '@minglo/types';
import type { Redis } from 'ioredis';
import { LOGGER, PG_POOL, REDIS } from '../infra/tokens';

/** Cache key convention: `<domain>:<entity>:<version>`. */
export const APP_CONFIG_CACHE_KEY = 'config:public:v1';
const CACHE_TTL_SECONDS = 30;

interface SettingRow {
  key: string;
  value: unknown;
}
interface FlagRow {
  key: string;
  enabled: boolean;
  allowed_countries: string[];
}

@Injectable()
export class AppConfigService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * Public, non-sensitive configuration for mobile clients: branding,
   * maintenance mode, minimum version and feature flags. Cached in Redis.
   */
  async getPublicConfig(): Promise<PublicAppConfig> {
    try {
      const cached = await this.redis.get(APP_CONFIG_CACHE_KEY);
      if (cached) return JSON.parse(cached) as PublicAppConfig;
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'app-config cache read failed');
    }

    const [settings, flags] = await Promise.all([
      this.pool.query<SettingRow>(
        'SELECT key, value FROM public.app_settings WHERE is_public = true',
      ),
      this.pool.query<FlagRow>(
        'SELECT key, enabled, allowed_countries FROM public.feature_flags ORDER BY key',
      ),
    ]);

    const s = new Map(settings.rows.map((r) => [r.key, r.value]));
    const config: PublicAppConfig = {
      appName:
        typeof s.get('brand.appName') === 'string'
          ? (s.get('brand.appName') as string)
          : brand.appName,
      tagline:
        typeof s.get('brand.tagline') === 'string'
          ? (s.get('brand.tagline') as string)
          : brand.tagline,
      maintenanceMode: s.get('app.maintenanceMode') === true,
      minimumSupportedAppVersion:
        typeof s.get('app.minimumSupportedVersion') === 'string'
          ? (s.get('app.minimumSupportedVersion') as string)
          : '0.0.0',
      features: Object.fromEntries(flags.rows.map((f) => [f.key, f.enabled])),
    };

    try {
      await this.redis.set(APP_CONFIG_CACHE_KEY, JSON.stringify(config), 'EX', CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'app-config cache write failed');
    }
    return config;
  }
}
