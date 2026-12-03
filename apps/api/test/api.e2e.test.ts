import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfigModule } from '../src/app-config/app-config.module';
import { HealthModule } from '../src/health/health.module';
import { InfraModule } from '../src/infra/infra.module';
import { API_ENV, LOGGER, PG_POOL, REDIS } from '../src/infra/tokens';
import { HttpExceptionFilter } from '../src/common/http-exception.filter';

/**
 * Unit-level HTTP tests with in-memory fakes for PostgreSQL and Redis.
 * Real-dependency tests live in tests/integration.
 */
const fakeLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

function makeFakes(opts: { dbUp: boolean }) {
  const store = new Map<string, string>();
  const pool = {
    query: vi.fn(async (sql: string) => {
      if (!opts.dbUp) throw new Error('connect ECONNREFUSED postgres://user:secret@db:5432/x');
      if (sql.includes('app_settings')) {
        return {
          rows: [
            { key: 'brand.appName', value: 'Minglo' },
            { key: 'app.maintenanceMode', value: false },
            { key: 'app.minimumSupportedVersion', value: '0.1.0' },
          ],
        };
      }
      if (sql.includes('feature_flags'))
        return { rows: [{ key: 'match.enabled', enabled: false, allowed_countries: [] }] };
      return { rows: [{ '?column?': 1 }] };
    }),
    end: vi.fn(async () => undefined),
  };
  const redis = {
    ping: vi.fn(async () => 'PONG'),
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    quit: vi.fn(async () => 'OK'),
  };
  return { pool, redis };
}

async function buildApp(dbUp: boolean) {
  const { pool, redis } = makeFakes({ dbUp });
  const moduleRef = await Test.createTestingModule({
    imports: [InfraModule, HealthModule, AppConfigModule],
  })
    .overrideProvider(API_ENV)
    .useValue({
      APP_ENV: 'test',
      APP_VERSION: '0.1.0-test',
      MIN_SUPPORTED_APP_VERSION: '0.1.0',
      LOG_LEVEL: 'error',
    })
    .overrideProvider(PG_POOL)
    .useValue(pool)
    .overrideProvider(REDIS)
    .useValue(redis)
    .overrideProvider(LOGGER)
    .useValue(fakeLogger)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalFilters(new HttpExceptionFilter(fakeLogger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, pool, redis };
}

describe('API (healthy dependencies)', () => {
  let ctx: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    ctx = await buildApp(true);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('GET /health returns liveness', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', service: 'api', version: '0.1.0-test' });
  });

  it('GET /ready reports dependencies up', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json().checks.database.status).toBe('up');
    expect(res.json().checks.redis.status).toBe('up');
  });

  it('GET /v1/version exposes minimum supported version', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/v1/version' });
    expect(res.json()).toMatchObject({ environment: 'test', minimumSupportedAppVersion: '0.1.0' });
  });

  it('GET /v1/app-config reads settings and caches them', async () => {
    const first = await ctx.app.inject({ method: 'GET', url: '/v1/app-config' });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      appName: 'Minglo',
      maintenanceMode: false,
      features: { 'match.enabled': false },
    });
    const callsAfterFirst = ctx.pool.query.mock.calls.length;
    await ctx.app.inject({ method: 'GET', url: '/v1/app-config' });
    expect(ctx.pool.query.mock.calls.length).toBe(callsAfterFirst);
  });

  it('unknown routes return the standard error shape', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

describe('API (database down)', () => {
  let ctx: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    ctx = await buildApp(false);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('GET /ready returns 503 and never leaks connection strings', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.status).toBe('not_ready');
    expect(body.checks.database.status).toBe('down');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('GET /health stays 200 when dependencies are down', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });
});
