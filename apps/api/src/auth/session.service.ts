import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool, withTransaction } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import { randomToken } from '@minglo/security/node';
import type { AuthTokens, SessionInfo } from '@minglo/types';
import type { DeviceInfo } from '@minglo/validation';
import type { Redis } from 'ioredis';
import { Errors } from '../common/app-error';
import { API_ENV, LOGGER, PG_POOL, REDIS } from '../infra/tokens';
import { AuthCrypto } from './auth-crypto.service';
import { AuthEventsService } from './auth-events.service';
import type { Queryable } from './db';
import { TokenService } from './token.service';

export type AuthMethod = 'password' | 'otp' | 'google' | 'apple' | 'register' | 'password_reset';

export type RevokeReason =
  | 'logout'
  | 'user_revoked'
  | 'password_changed'
  | 'refresh_reuse'
  | 'suspended'
  | 'deleted'
  | 'mfa_changed'
  | 'expired'
  | 'admin';

export interface SessionContext {
  ipHash: string;
  country: string | null;
}

const AMR: Record<AuthMethod, string> = {
  password: 'pwd',
  otp: 'otp',
  google: 'fed',
  apple: 'fed',
  register: 'otp',
  password_reset: 'otp',
};

/**
 * Sessions with rotating refresh tokens. Access tokens are short-lived JWTs;
 * revocation is pushed to Redis so every instance (API + realtime) honours it
 * within one access-token lifetime at most — usually immediately.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly crypto: AuthCrypto,
    private readonly tokens: TokenService,
    private readonly events: AuthEventsService,
  ) {}

  installationHash(installationId: string): string {
    return this.crypto.identifierHash('install', installationId);
  }

  async upsertDevice(
    db: Queryable,
    userId: string,
    device: DeviceInfo,
    ctx: SessionContext,
  ): Promise<{ id: string; isNew: boolean }> {
    const { rows } = await db.query<{ id: string; is_new: boolean }>(
      `INSERT INTO user_devices (user_id, installation_hash, platform, model, os_version, app_version, last_ip_hash, last_country)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id, installation_hash) DO UPDATE
         SET platform = EXCLUDED.platform, model = EXCLUDED.model, os_version = EXCLUDED.os_version,
             app_version = EXCLUDED.app_version, last_ip_hash = EXCLUDED.last_ip_hash,
             last_country = COALESCE(EXCLUDED.last_country, user_devices.last_country), last_seen_at = now()
       RETURNING id, (xmax = 0) AS is_new`,
      [
        userId,
        this.installationHash(device.installationId),
        device.platform,
        device.model ?? null,
        device.osVersion ?? null,
        device.appVersion ?? null,
        ctx.ipHash,
        ctx.country,
      ],
    );
    return { id: rows[0]!.id, isNew: rows[0]!.is_new };
  }

  /** Distinct accounts first seen on this installation recently (duplicate-account signal). */
  async accountsOnInstallation(installationId: string, days = 30): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(DISTINCT user_id) AS n FROM user_devices
        WHERE installation_hash = $1 AND first_seen_at > now() - make_interval(days => $2)`,
      [this.installationHash(installationId), days],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Device facts used for suspicious-login detection. */
  async deviceHistory(userId: string, installationId: string) {
    const { rows } = await this.pool.query<{
      known: boolean;
      device_count: string;
      countries: string[];
    }>(
      `SELECT bool_or(installation_hash = $2) AS known, count(*) AS device_count,
              coalesce(array_agg(DISTINCT last_country) FILTER (WHERE last_country IS NOT NULL), '{}') AS countries
         FROM user_devices WHERE user_id = $1`,
      [userId, this.installationHash(installationId)],
    );
    const r = rows[0];
    return {
      known: r?.known ?? false,
      deviceCount: Number(r?.device_count ?? 0),
      countries: r?.countries ?? [],
    };
  }

  async create(
    input: {
      userId: string;
      device: DeviceInfo;
      method: AuthMethod;
      mfaVerified: boolean;
      ctx: SessionContext;
    },
    db?: Queryable,
  ): Promise<AuthTokens> {
    const run = async (tx: Queryable) => {
      const device = await this.upsertDevice(tx, input.userId, input.device, input.ctx);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO auth_sessions (user_id, device_id, auth_method, mfa_verified, ip_hash, country, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) RETURNING id`,
        [
          input.userId,
          device.id,
          input.method,
          input.mfaVerified,
          input.ctx.ipHash,
          input.ctx.country,
          this.env.SESSION_MAX_DAYS,
        ],
      );
      const sessionId = rows[0]!.id;
      const refresh = await this.insertRefreshToken(tx, sessionId);
      return { sessionId, refresh };
    };
    const { sessionId, refresh } = db ? await run(db) : await withTransaction(this.pool, run);
    const amr = [AMR[input.method], ...(input.mfaVerified ? ['mfa'] : [])];
    const access = await this.tokens.signAccessToken({ userId: input.userId, sessionId, amr });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: refresh.token,
      refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
      sessionId,
    };
  }

  private async insertRefreshToken(db: Queryable, sessionId: string) {
    const token = randomToken(32);
    const { rows } = await db.query<{ expires_at: Date }>(
      `INSERT INTO auth_refresh_tokens (session_id, token_hash, expires_at)
       SELECT $1, $2, least(now() + make_interval(days => $3), s.expires_at)
         FROM auth_sessions s WHERE s.id = $1
       RETURNING expires_at`,
      [sessionId, this.crypto.tokenHash(token), this.env.REFRESH_TOKEN_TTL_DAYS],
    );
    return { token, expiresAt: rows[0]!.expires_at };
  }

  /**
   * Rotates a refresh token. Reusing a consumed token is treated as theft:
   * the whole session is revoked and the user must sign in again.
   */
  async refresh(
    refreshToken: string,
    ctx: SessionContext,
  ): Promise<{ tokens: AuthTokens; userId: string }> {
    const result = await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{
        token_id: string;
        used: boolean;
        token_expired: boolean;
        session_id: string;
        user_id: string;
        revoked: boolean;
        session_expired: boolean;
        auth_method: AuthMethod;
        mfa_verified: boolean;
        status: string;
      }>(
        `SELECT rt.id AS token_id, rt.used_at IS NOT NULL AS used, rt.expires_at <= now() AS token_expired,
                s.id AS session_id, s.user_id, s.revoked_at IS NOT NULL AS revoked,
                s.expires_at <= now() AS session_expired, s.auth_method, s.mfa_verified, u.status
           FROM auth_refresh_tokens rt
           JOIN auth_sessions s ON s.id = rt.session_id
           JOIN users u ON u.id = s.user_id
          WHERE rt.token_hash = $1
          FOR UPDATE OF rt, s`,
        [this.crypto.tokenHash(refreshToken)],
      );
      const row = rows[0];
      if (!row) return { kind: 'invalid' as const };
      if (row.revoked || row.session_expired || row.token_expired)
        return { kind: 'invalid' as const };
      if (row.used) {
        await this.revokeSessionRow(tx, row.session_id, 'refresh_reuse');
        return { kind: 'reuse' as const, userId: row.user_id, sessionId: row.session_id };
      }
      if (row.status !== 'active') {
        await this.revokeSessionRow(
          tx,
          row.session_id,
          row.status === 'deleted' ? 'deleted' : 'suspended',
        );
        return { kind: 'inactive' as const, status: row.status };
      }
      await tx.query('UPDATE auth_refresh_tokens SET used_at = now() WHERE id = $1', [
        row.token_id,
      ]);
      await tx.query(
        'UPDATE auth_sessions SET last_used_at = now(), ip_hash = $2, country = COALESCE($3, country) WHERE id = $1',
        [row.session_id, ctx.ipHash, ctx.country],
      );
      const refresh = await this.insertRefreshToken(tx, row.session_id);
      return { kind: 'ok' as const, row, refresh };
    });

    if (result.kind === 'invalid') throw Errors.unauthorized();
    if (result.kind === 'reuse') {
      await this.markRevoked([result.sessionId]);
      await this.events.record({
        type: 'refresh_reuse',
        userId: result.userId,
        ipHash: ctx.ipHash,
        detail: { sessionId: result.sessionId },
      });
      throw Errors.unauthorized('For your security, please sign in again.');
    }
    if (result.kind === 'inactive') {
      throw Errors.forbidden('ACCOUNT_SUSPENDED', 'This account is not active.');
    }
    const { row, refresh } = result;
    const amr = [AMR[row.auth_method], ...(row.mfa_verified ? ['mfa'] : [])];
    const access = await this.tokens.signAccessToken({
      userId: row.user_id,
      sessionId: row.session_id,
      amr,
    });
    return {
      userId: row.user_id,
      tokens: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        refreshToken: refresh.token,
        refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
        sessionId: row.session_id,
      },
    };
  }

  private async revokeSessionRow(db: Queryable, sessionId: string, reason: RevokeReason) {
    await db.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoke_reason = $2 WHERE id = $1 AND revoked_at IS NULL`,
      [sessionId, reason],
    );
  }

  async revoke(userId: string, sessionId: string, reason: RevokeReason): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE auth_sessions SET revoked_at = now(), revoke_reason = $3
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [sessionId, userId, reason],
    );
    await this.markRevoked([sessionId]);
    return (rowCount ?? 0) > 0;
  }

  /** Revokes every active session of a user, optionally keeping one (the caller's). */
  async revokeAll(
    userId: string,
    reason: RevokeReason,
    exceptSessionId?: string,
    db: Queryable = this.pool,
  ) {
    const { rows } = await db.query<{ id: string }>(
      `UPDATE auth_sessions SET revoked_at = now(), revoke_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid)
        RETURNING id`,
      [userId, reason, exceptSessionId ?? null],
    );
    await this.markRevoked(rows.map((r) => r.id));
    return rows.length;
  }

  /** Pushes revocations to Redis so access tokens stop working before they expire. */
  async markRevoked(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const ttl = this.env.ACCESS_TOKEN_TTL_SECONDS + 60;
    try {
      const multi = this.redis.multi();
      for (const id of sessionIds) multi.set(`auth:revoked:sid:${id}`, '1', 'EX', ttl);
      await multi.exec();
    } catch (err) {
      this.logger.error({ err: (err as Error).message }, 'failed to publish session revocation');
    }
  }

  async blockUserTokens(userId: string): Promise<void> {
    await this.redis.set(
      `auth:blocked:user:${userId}`,
      '1',
      'EX',
      this.env.ACCESS_TOKEN_TTL_SECONDS + 60,
    );
  }

  async unblockUserTokens(userId: string): Promise<void> {
    await this.redis.del(`auth:blocked:user:${userId}`);
  }

  /**
   * True when the session or user was revoked. If Redis is unreachable we fail
   * open (tokens live ≤ ACCESS_TOKEN_TTL_SECONDS) and log loudly; refresh still
   * checks PostgreSQL, so a revoked session can never be extended.
   */
  async isRevoked(sessionId: string, userId: string): Promise<boolean> {
    try {
      const [sid, user] = await this.redis.mget(
        `auth:revoked:sid:${sessionId}`,
        `auth:blocked:user:${userId}`,
      );
      return sid !== null || user !== null;
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'revocation check unavailable');
      return false;
    }
  }

  async list(userId: string, currentSessionId: string): Promise<SessionInfo[]> {
    const { rows } = await this.pool.query<{
      id: string;
      auth_method: string;
      platform: string | null;
      model: string | null;
      country: string | null;
      created_at: Date;
      last_used_at: Date;
    }>(
      `SELECT s.id, s.auth_method, d.platform, d.model, s.country, s.created_at, s.last_used_at
         FROM auth_sessions s LEFT JOIN user_devices d ON d.id = s.device_id
        WHERE s.user_id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
        ORDER BY s.last_used_at DESC LIMIT 50`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      current: r.id === currentSessionId,
      authMethod: r.auth_method,
      platform: r.platform,
      deviceModel: r.model,
      country: r.country,
      createdAt: r.created_at.toISOString(),
      lastUsedAt: r.last_used_at.toISOString(),
    }));
  }

  async sessionMeta(sessionId: string) {
    const { rows } = await this.pool.query<{ created_at: Date; mfa_verified: boolean }>(
      'SELECT created_at, mfa_verified FROM auth_sessions WHERE id = $1',
      [sessionId],
    );
    return rows[0] ?? null;
  }
}
