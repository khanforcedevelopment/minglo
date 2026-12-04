import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type ApiEnv, apiEnvSchema, parseEnv } from '@minglo/config';
import { type Pool, createPool } from '@minglo/database';
import { type Logger, createLogger } from '@minglo/observability';
import { Redis } from 'ioredis';
import { API_ENV, LOGGER, PG_POOL, REDIS } from './tokens';

@Global()
@Module({
  providers: [
    { provide: API_ENV, useFactory: (): ApiEnv => parseEnv(apiEnvSchema) },
    {
      provide: LOGGER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Logger =>
        createLogger({
          service: 'api',
          level: env.LOG_LEVEL,
          environment: env.APP_ENV,
          version: env.APP_VERSION,
        }),
    },
    {
      provide: PG_POOL,
      inject: [API_ENV, LOGGER],
      useFactory: (env: ApiEnv, logger: Logger): Pool =>
        createPool({
          connectionString: env.DATABASE_URL,
          max: env.DATABASE_POOL_MAX,
          applicationName: 'minglo-api',
          onIdleError: (err) => logger.warn({ err: err.message }, 'idle database connection lost'),
        }),
    },
    {
      provide: REDIS,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Redis =>
        new Redis(env.REDIS_URL, {
          lazyConnect: false,
          maxRetriesPerRequest: 2,
          enableOfflineQueue: false,
          connectionName: 'minglo-api',
        }),
    },
  ],
  exports: [API_ENV, LOGGER, PG_POOL, REDIS],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.pool.end(), this.redis.quit()]);
  }
}
