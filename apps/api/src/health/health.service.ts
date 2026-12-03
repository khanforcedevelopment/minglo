import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool, pingDatabase } from '@minglo/database';
import type {
  DependencyStatus,
  HealthResponse,
  ReadinessResponse,
  VersionResponse,
} from '@minglo/types';
import type { Redis } from 'ioredis';
import { API_ENV, PG_POOL, REDIS } from '../infra/tokens';

const CHECK_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();
  private shuttingDown = false;

  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Called on SIGTERM so load balancers stop routing new traffic (connection draining). */
  markShuttingDown(): void {
    this.shuttingDown = true;
  }

  liveness(): HealthResponse {
    return {
      status: 'ok',
      service: 'api',
      version: this.env.APP_VERSION,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      timestamp: new Date().toISOString(),
    };
  }

  async readiness(): Promise<ReadinessResponse> {
    const checks: ReadinessResponse['checks'] = {};

    const run = async (name: string, fn: () => Promise<unknown>) => {
      const started = Date.now();
      try {
        await withTimeout(fn(), CHECK_TIMEOUT_MS);
        checks[name] = { status: 'up' as DependencyStatus, latencyMs: Date.now() - started };
      } catch (err) {
        checks[name] = {
          status: 'down',
          latencyMs: Date.now() - started,
          // Only the error class/message — never connection strings.
          error: (err as Error).message.replace(/\w+:\/\/\S+/g, '[url]'),
        };
      }
    };

    await Promise.all([
      run('database', () => pingDatabase(this.pool)),
      run('redis', () => this.redis.ping()),
    ]);

    if (this.shuttingDown) checks.lifecycle = { status: 'down', error: 'shutting down' };

    const ready = Object.values(checks).every((c) => c.status === 'up');
    return {
      status: ready ? 'ready' : 'not_ready',
      service: 'api',
      checks,
      timestamp: new Date().toISOString(),
    };
  }

  version(): VersionResponse {
    return {
      service: 'api',
      version: this.env.APP_VERSION,
      commit: this.env.GIT_COMMIT ?? null,
      environment: this.env.APP_ENV,
      minimumSupportedAppVersion: this.env.MIN_SUPPORTED_APP_VERSION,
    };
  }
}
