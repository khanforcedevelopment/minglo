/**
 * Shared setup for API integration tests: a throwaway database, a dedicated
 * Redis logical database, generated keys, and helpers to sign people up.
 */
import 'reflect-metadata';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createPool, migrate } from '@minglo/database';
import { open } from '@minglo/security/node';
import { Redis } from 'ioredis';
import pg from 'pg';
import { expect } from 'vitest';
import { APP_CONFIG_CACHE_KEY } from '../src/app-config/app-config.service';
import { createApp } from '../src/bootstrap';

// Response bodies are asserted field by field; a loose type keeps tests readable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export const PASSWORD = 'Correct-horse-42';
const migrationsDir = path.resolve(__dirname, '../../../database/migrations');

export const baseProfile = {
  displayName: 'Test User',
  dateOfBirth: '1995-05-05',
  gender: 'woman',
  countryCode: 'PK',
  preferences: { interestedIn: 'men', ageMin: 21, ageMax: 40, maxDistanceKm: 50 },
  acceptTerms: true,
};

export interface Harness {
  app: NestFastifyApplication;
  pool: pg.Pool;
  redis: Redis;
  storageDir: string;
  call(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    opts?: { body?: unknown; token?: string; ip?: string; raw?: Buffer; contentType?: string },
  ): Promise<{ status: number; body: Json; raw: Buffer; headers: Record<string, unknown> }>;
  register(
    overrides?: Partial<typeof baseProfile>,
  ): Promise<{ userId: string; token: string; email: string }>;
  setFlag(key: string, enabled: boolean): Promise<void>;
  close(): Promise<void>;
}

let ipCounter = 10;

export async function createHarness(
  name: string,
  env: Record<string, string> = {},
): Promise<Harness> {
  const adminUrl = process.env.DATABASE_URL!;
  const dbName = `minglo_${name}_it_${Date.now()}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const pool = createPool({ connectionString: url.toString(), max: 4 });
  await migrate(pool, migrationsDir);

  const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redisUrl.pathname = '/13';
  const redis = new Redis(redisUrl.toString());
  await redis.flushdb();

  const storageDir = await mkdtemp(path.join(os.tmpdir(), 'minglo-storage-'));
  const sealingKey = randomBytes(32).toString('base64');
  const keys = generateKeyPairSync('ed25519');
  Object.assign(process.env, {
    APP_ENV: 'test',
    LOG_LEVEL: 'error',
    DATABASE_URL: url.toString(),
    REDIS_URL: redisUrl.toString(),
    RATE_LIMIT_PER_MINUTE: '10000',
    AUTH_JWT_PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    AUTH_JWT_PUBLIC_KEY: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    AUTH_HASH_PEPPER: randomBytes(32).toString('hex'),
    DATA_SEALING_KEY: sealingKey,
    OTP_DEV_ECHO: 'false',
    CAPTCHA_PROVIDER: 'none',
    MAX_ACCOUNTS_PER_DEVICE: '20',
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: storageDir,
    API_PUBLIC_URL: 'http://api.test',
    ...env,
  });

  const app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const call: Harness['call'] = async (method, target, opts = {}) => {
    const res = await app.inject({
      method,
      url: target.replace('http://api.test', ''),
      headers: {
        'x-forwarded-for': opts.ip ?? '198.51.100.1',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(opts.raw ? { 'content-type': opts.contentType ?? 'application/octet-stream' } : {}),
      },
      payload: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });
    const isJson = String(res.headers['content-type'] ?? '').includes('json');
    return {
      status: res.statusCode,
      body: isJson && res.body ? (res.json() as Json) : ({} as Json),
      raw: res.rawPayload,
      headers: res.headers,
    };
  };

  const codeFor = async (challengeId: string) => {
    const { rows } = await pool.query<{ payload: { sealed: string } }>(
      `SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'otp.delivery.requested'
        ORDER BY id DESC LIMIT 1`,
      [challengeId],
    );
    return (JSON.parse(open(rows[0]!.payload.sealed, sealingKey, challengeId)) as { code: string })
      .code;
  };

  const register: Harness['register'] = async (overrides = {}) => {
    const email = `user-${randomUUID()}@example.com`;
    const ip = `203.0.113.${ipCounter++ % 250}`;
    const device = {
      installationId: `it_${randomUUID().replaceAll('-', '')}`,
      platform: 'android',
    };
    const reg = await call('POST', '/v1/auth/register/email', {
      ip,
      body: { ...baseProfile, ...overrides, email, password: PASSWORD, device },
    });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const challengeId = reg.body.challenge.challengeId as string;
    const ok = await call('POST', '/v1/auth/otp/verify', {
      ip,
      body: { challengeId, code: await codeFor(challengeId), device },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    return { userId: ok.body.user.id, token: ok.body.tokens.accessToken, email };
  };

  const setFlag = async (key: string, enabled: boolean) => {
    await pool.query('UPDATE feature_flags SET enabled = $2 WHERE key = $1', [key, enabled]);
    await redis.del(APP_CONFIG_CACHE_KEY);
  };

  const close = async () => {
    await app.close();
    await pool.end();
    await redis.quit();
    await rm(storageDir, { recursive: true, force: true });
    const a = new pg.Client({ connectionString: adminUrl });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await a.end();
  };

  return { app, pool, redis, storageDir, call, register, setFlag, close };
}
