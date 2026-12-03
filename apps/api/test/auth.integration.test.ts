/**
 * Auth integration tests: the real API (Nest + Fastify) against a throwaway
 * PostgreSQL database and a dedicated Redis logical database.
 *
 * Run with `pnpm --filter @minglo/api test:integration` (DATABASE_URL and
 * REDIS_URL must point at docker compose services). Skipped without DATABASE_URL.
 */
import 'reflect-metadata';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createPool, migrate } from '@minglo/database';
import { open, totpCode, totpStep } from '@minglo/security/node';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountService } from '../src/auth/account.service';
import { SocialAuthService } from '../src/auth/social.service';
import { createApp } from '../src/bootstrap';

const redisBase = process.env.REDIS_URL ?? 'redis://localhost:6379';
const adminUrl = process.env.DATABASE_URL;
const migrationsDir = path.resolve(__dirname, '../../../database/migrations');
const dbName = `minglo_auth_it_${Date.now()}`;
const sealingKey = randomBytes(32).toString('base64');
const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
const PASSWORD = 'Correct-horse-42';

// Response bodies are asserted field by field; a loose type keeps the tests readable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

let ipCounter = 10;
const nextIp = () => `203.0.113.${ipCounter++}`;
const installationId = () => `it_${randomUUID().replaceAll('-', '')}`;
const device = (id = installationId()) => ({
  installationId: id,
  platform: 'android' as const,
  model: 'Test',
});

const profile = {
  displayName: 'Test User',
  dateOfBirth: '1995-05-05',
  gender: 'woman',
  countryCode: 'PK',
  preferences: { interestedIn: 'men', ageMin: 21, ageMax: 40, maxDistanceKm: 50 },
  acceptTerms: true,
};

describe.skipIf(!adminUrl)('auth (integration)', () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let googleKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

  type InjectOpts = { body?: unknown; token?: string; ip?: string; country?: string };
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, opts: InjectOpts = {}) => {
    const res = await app.inject({
      method,
      url,
      headers: {
        'x-forwarded-for': opts.ip ?? '198.51.100.1',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.country ? { 'cf-ipcountry': opts.country } : {}),
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      payload: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    return { status: res.statusCode, body: res.body ? (res.json() as Json) : ({} as Json) };
  };

  /** Reads the code the worker would deliver, by unsealing the outbox payload. */
  const codeFor = async (challengeId: string): Promise<string> => {
    const { rows } = await pool.query<{ payload: { sealed: string } }>(
      `SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'otp.delivery.requested'
        ORDER BY id DESC LIMIT 1`,
      [challengeId],
    );
    expect(rows[0], `no delivery queued for challenge ${challengeId}`).toBeDefined();
    return (JSON.parse(open(rows[0]!.payload.sealed, sealingKey, challengeId)) as { code: string })
      .code;
  };

  /** Registers with email and verifies; returns tokens and the device used. */
  const registerUser = async (
    overrides: { email?: string; device?: ReturnType<typeof device>; ip?: string } = {},
  ) => {
    const email = overrides.email ?? `user-${randomUUID()}@example.com`;
    const dev = overrides.device ?? device();
    const ip = overrides.ip ?? nextIp();
    const reg = await call('POST', '/v1/auth/register/email', {
      ip,
      body: { ...profile, email, password: PASSWORD, device: dev },
    });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const challengeId = reg.body.challenge.challengeId as string;
    const verified = await call('POST', '/v1/auth/otp/verify', {
      ip,
      body: { challengeId, code: await codeFor(challengeId), device: dev },
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    return { email, device: dev, ip, tokens: verified.body.tokens, user: verified.body.user };
  };

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = createPool({ connectionString: url.toString(), max: 4 });
    await migrate(pool, migrationsDir);

    const redisUrl = new URL(redisBase);
    redisUrl.pathname = '/14';
    const { Redis } = await import('ioredis');
    const redis = new Redis(redisUrl.toString());
    await redis.flushdb();
    await redis.quit();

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
      LOGIN_MAX_FAILURES: '5',
      MAX_ACCOUNTS_PER_DEVICE: '2',
      GOOGLE_OAUTH_CLIENT_IDS: GOOGLE_CLIENT_ID,
      CAPTCHA_PROVIDER: 'none',
      TRUSTED_COUNTRY_HEADER: 'cf-ipcountry',
    });

    app = await createApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    // Local stand-in for Google's JWKS so social sign-in is tested without the network.
    const pair = await generateKeyPair('RS256');
    googleKey = pair.privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'it-google', alg: 'RS256' };
    app.get(SocialAuthService).useKeySets({ google: createLocalJWKSet({ keys: [jwk] }) });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it('registers with email, stores consent, and verifies the code', async () => {
    const ip = nextIp();
    const dev = device();
    const email = `new-${randomUUID()}@example.com`;
    const reg = await call('POST', '/v1/auth/register/email', {
      ip,
      body: { ...profile, email, password: PASSWORD, device: dev },
    });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ status: 'challenge_required', reason: 'verify_contact' });
    expect(reg.body.challenge.devCode).toBeUndefined();

    const challengeId = reg.body.challenge.challengeId as string;
    const wrong = await call('POST', '/v1/auth/otp/verify', {
      ip,
      body: { challengeId, code: '000000', device: dev },
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_CODE');

    const ok = await call('POST', '/v1/auth/otp/verify', {
      ip,
      body: { challengeId, code: await codeFor(challengeId), device: dev },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({
      status: 'active',
      emailVerified: true,
      hasPassword: true,
    });

    const consents = await pool.query(
      `SELECT consent_type FROM consent_records WHERE user_id = $1 ORDER BY consent_type`,
      [ok.body.user.id],
    );
    expect(consents.rows.map((r) => r.consent_type)).toEqual([
      'age_confirmation',
      'privacy',
      'terms',
    ]);

    const reused = await call('POST', '/v1/auth/otp/verify', {
      ip,
      body: { challengeId, code: await codeFor(challengeId), device: dev },
    });
    expect(reused.status).toBe(400);

    const me = await call('GET', '/v1/me', { token: ok.body.tokens.accessToken });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(email);
  });

  it('rejects under-18 sign-ups, disposable email and duplicate email aliases', async () => {
    const underage = await call('POST', '/v1/auth/register/email', {
      ip: nextIp(),
      body: {
        ...profile,
        dateOfBirth: '2015-01-01',
        email: 'kid@example.com',
        password: PASSWORD,
        device: device(),
      },
    });
    expect(underage.status).toBe(400);
    expect(underage.body.error.code).toBe('VALIDATION_FAILED');

    const disposable = await call('POST', '/v1/auth/register/email', {
      ip: nextIp(),
      body: { ...profile, email: 'x@mailinator.com', password: PASSWORD, device: device() },
    });
    expect(disposable.status).toBe(422);
    expect(disposable.body.error.code).toBe('DISPOSABLE_EMAIL');

    await registerUser({ email: 'jane.doe@gmail.com' });
    const alias = await call('POST', '/v1/auth/register/email', {
      ip: nextIp(),
      body: {
        ...profile,
        email: 'Jane.Doe+dating@gmail.com',
        password: PASSWORD,
        device: device(),
      },
    });
    expect(alias.status).toBe(409);
  });

  it('caps the number of accounts created on one device', async () => {
    const shared = device();
    await registerUser({ device: shared });
    await registerUser({ device: shared });
    const third = await call('POST', '/v1/auth/register/email', {
      ip: nextIp(),
      body: {
        ...profile,
        email: `third-${randomUUID()}@example.com`,
        password: PASSWORD,
        device: shared,
      },
    });
    expect(third.status).toBe(403);
    expect(third.body.error.code).toBe('DEVICE_ACCOUNT_LIMIT');
  });

  it('rotates refresh tokens and revokes the session when an old token is reused', async () => {
    const { tokens } = await registerUser();
    const first = await call('POST', '/v1/auth/refresh', {
      body: { refreshToken: tokens.refreshToken },
    });
    expect(first.status).toBe(200);
    expect(first.body.tokens.refreshToken).not.toBe(tokens.refreshToken);

    const replay = await call('POST', '/v1/auth/refresh', {
      body: { refreshToken: tokens.refreshToken },
    });
    expect(replay.status).toBe(401);

    // The whole session is gone, including the newest refresh token and the access token.
    const after = await call('POST', '/v1/auth/refresh', {
      body: { refreshToken: first.body.tokens.refreshToken },
    });
    expect(after.status).toBe(401);
    const me = await call('GET', '/v1/me', { token: first.body.tokens.accessToken });
    expect(me.status).toBe(401);
  });

  it('signs in with a password, logs out, and locks after repeated failures', async () => {
    const { email, device: dev, ip } = await registerUser();
    const login = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(login.status).toBe(200);
    expect(login.body.status).toBe('authenticated');

    const logout = await call('POST', '/v1/auth/logout', { token: login.body.tokens.accessToken });
    expect(logout.status).toBe(204);
    const me = await call('GET', '/v1/me', { token: login.body.tokens.accessToken });
    expect(me.status).toBe(401);

    for (let i = 0; i < 5; i++) {
      const bad = await call('POST', '/v1/auth/login/email', {
        ip: nextIp(),
        body: { email, password: 'Wrong-password-1', device: dev },
      });
      expect(bad.status).toBe(401);
    }
    const locked = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(locked.status).toBe(429);
  });

  it('asks for a step-up code on a new device in a new country', async () => {
    const { email, device: dev, ip } = await registerUser();
    const home = await call('POST', '/v1/auth/login/email', {
      ip,
      country: 'PK',
      body: { email, password: PASSWORD, device: dev },
    });
    expect(home.body.status).toBe('authenticated');

    const strangerDevice = device();
    const abroad = await call('POST', '/v1/auth/login/email', {
      ip: nextIp(),
      country: 'BR',
      body: { email, password: PASSWORD, device: strangerDevice },
    });
    expect(abroad.status).toBe(200);
    expect(abroad.body).toMatchObject({ status: 'challenge_required', reason: 'suspicious_login' });

    const challengeId = abroad.body.challenge.challengeId as string;
    const done = await call('POST', '/v1/auth/otp/verify', {
      body: { challengeId, code: await codeFor(challengeId), device: strangerDevice },
    });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('authenticated');
  });

  it('enforces TOTP MFA with replay protection and single-use recovery codes', async () => {
    const { email, device: dev, ip, tokens } = await registerUser();
    const setup = await call('POST', '/v1/me/mfa/totp/setup', { token: tokens.accessToken });
    expect(setup.status).toBe(200);
    const secret = setup.body.secret as string;
    const step = totpStep();
    const enable = await call('POST', '/v1/me/mfa/totp/enable', {
      token: tokens.accessToken,
      body: { code: totpCode(secret, step) },
    });
    expect(enable.status).toBe(200);
    const recoveryCodes = enable.body.recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(10);

    const login = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(login.body.status).toBe('mfa_required');

    // The code already used to enable MFA cannot be replayed.
    const replay = await call('POST', '/v1/auth/mfa/verify', {
      body: { mfaToken: login.body.mfaToken, code: totpCode(secret, step) },
    });
    expect(replay.status).toBe(400);

    const viaRecovery = await call('POST', '/v1/auth/mfa/verify', {
      body: { mfaToken: login.body.mfaToken, recoveryCode: recoveryCodes[0] },
    });
    expect(viaRecovery.status).toBe(200);
    expect(viaRecovery.body.status).toBe('authenticated');

    const tokenReuse = await call('POST', '/v1/auth/mfa/verify', {
      body: { mfaToken: login.body.mfaToken, recoveryCode: recoveryCodes[1] },
    });
    expect(tokenReuse.status).toBe(401);

    const again = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    const usedRecovery = await call('POST', '/v1/auth/mfa/verify', {
      body: { mfaToken: again.body.mfaToken, recoveryCode: recoveryCodes[0] },
    });
    expect(usedRecovery.status).toBe(400);
  });

  it('resets a password with a code and signs out every device', async () => {
    const { email, device: dev, ip, tokens } = await registerUser();
    const forgot = await call('POST', '/v1/auth/password/forgot', { ip, body: { email } });
    expect(forgot.status).toBe(202);
    const challengeId = forgot.body.challengeId as string;

    const ghost = await call('POST', '/v1/auth/password/forgot', {
      ip,
      body: { email: 'nobody@example.com' },
    });
    expect(ghost.status).toBe(202);
    expect(Object.keys(ghost.body).sort()).toEqual(Object.keys(forgot.body).sort());

    const reset = await call('POST', '/v1/auth/password/reset', {
      ip,
      body: { challengeId, code: await codeFor(challengeId), newPassword: 'Another-secret-77' },
    });
    expect(reset.status).toBe(200);

    expect((await call('GET', '/v1/me', { token: tokens.accessToken })).status).toBe(401);
    const oldPw = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(oldPw.status).toBe(401);
    const newPw = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: 'Another-secret-77', device: dev },
    });
    expect(newPw.body.status).toBe('authenticated');
  });

  it('suspension blocks sign-in and revokes live sessions', async () => {
    const { email, device: dev, ip, tokens, user } = await registerUser();
    await app.get(AccountService).suspend({
      userId: user.id,
      kind: 'suspension',
      reasonCode: 'test_reason',
      endsAt: new Date(Date.now() + 3_600_000),
    });
    expect((await call('GET', '/v1/me', { token: tokens.accessToken })).status).toBe(401);
    const login = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(login.status).toBe(403);

    await app.get(AccountService).unsuspend(user.id);
    const back = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    expect(back.body.status).toBe('authenticated');
  });

  it('lists and revokes sessions from another device', async () => {
    const { email, device: dev, ip, tokens } = await registerUser();
    const second = await call('POST', '/v1/auth/login/email', {
      ip,
      body: { email, password: PASSWORD, device: dev },
    });
    const list = await call('GET', '/v1/me/sessions', { token: tokens.accessToken });
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(2);

    const others = await call('POST', '/v1/me/sessions/revoke-others', {
      token: tokens.accessToken,
    });
    expect(others.status).toBe(200);
    expect((await call('GET', '/v1/me', { token: second.body.tokens.accessToken })).status).toBe(
      401,
    );
    expect((await call('GET', '/v1/me', { token: tokens.accessToken })).status).toBe(200);
  });

  it('schedules and cancels account deletion (password required)', async () => {
    const { tokens } = await registerUser();
    const noPw = await call('POST', '/v1/me/deletion', { token: tokens.accessToken, body: {} });
    expect(noPw.status).toBe(401);
    const scheduled = await call('POST', '/v1/me/deletion', {
      token: tokens.accessToken,
      body: { password: PASSWORD },
    });
    expect(scheduled.status).toBe(202);
    const days = (new Date(scheduled.body.scheduledFor).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    const me = await call('GET', '/v1/me', { token: tokens.accessToken });
    expect(me.body.deletionScheduledFor).toBe(scheduled.body.scheduledFor);
    const cancel = await call('DELETE', '/v1/me/deletion', { token: tokens.accessToken });
    expect(cancel.body).toEqual({ cancelled: true });
  });

  it('signs in with Google: new users finish registration, existing emails are never auto-linked', async () => {
    const idToken = (sub: string, email: string) =>
      new SignJWT({ email, email_verified: true })
        .setProtectedHeader({ alg: 'RS256', kid: 'it-google' })
        .setIssuer('https://accounts.google.com')
        .setAudience(GOOGLE_CLIENT_ID)
        .setSubject(sub)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(googleKey);

    const dev = device();
    const fresh = await call('POST', '/v1/auth/social/google', {
      ip: nextIp(),
      body: { idToken: await idToken('g-1001', `g-${randomUUID()}@example.com`), device: dev },
    });
    expect(fresh.status).toBe(200);
    expect(fresh.body.status).toBe('registration_required');

    const complete = await call('POST', '/v1/auth/social/complete', {
      ip: nextIp(),
      body: { ...profile, socialToken: fresh.body.socialToken, device: dev },
    });
    expect(complete.status, JSON.stringify(complete.body)).toBe(201);
    expect(complete.body.user.linkedProviders).toEqual(['google']);

    const again = await call('POST', '/v1/auth/social/google', {
      ip: nextIp(),
      body: { idToken: await idToken('g-1001', 'whatever@example.com'), device: dev },
    });
    expect(again.body.status).toBe('authenticated');

    const { email } = await registerUser();
    const clash = await call('POST', '/v1/auth/social/google', {
      ip: nextIp(),
      body: { idToken: await idToken('g-2002', email), device: device() },
    });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('ACCOUNT_EXISTS_LINK_REQUIRED');

    const forged = await call('POST', '/v1/auth/social/google', {
      ip: nextIp(),
      body: {
        idToken: (await idToken('g-3003', 'x@example.com')).slice(0, -4) + 'AAAA',
        device: device(),
      },
    });
    expect(forged.status).toBe(401);
  });

  it('requires a valid access token on /v1/me', async () => {
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', { token: 'not-a-jwt' })).status).toBe(401);
  });
});
