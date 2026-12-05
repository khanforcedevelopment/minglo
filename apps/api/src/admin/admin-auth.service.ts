import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import {
  buildOtpauthUrl,
  generateTotpSecret,
  randomToken,
  verifyTotp,
} from '@minglo/security/node';
import { AuthCrypto } from '../auth/auth-crypto.service';
import { PasswordService } from '../auth/password.service';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';

export type AdminStage = 'pending_mfa' | 'enroll_mfa' | 'active';

export interface AdminSecurity {
  sessionIdleMinutes: number;
  sessionMaxHours: number;
  pendingMinutes: number;
  maxFailedLogins: number;
  lockMinutes: number;
}

const DEFAULTS: AdminSecurity = {
  sessionIdleMinutes: 30,
  sessionMaxHours: 12,
  pendingMinutes: 10,
  maxFailedLogins: 5,
  lockMinutes: 15,
};

export interface AdminContext {
  adminId: string;
  sessionId: string;
  role: string;
  permissions: string[];
}

interface AdminRow {
  id: string;
  email: string;
  status: string;
  password_hash: string | null;
  mfa_enrolled: boolean;
  totp_secret_sealed: string | null;
  totp_last_step: string | null;
  failed_logins: number;
  locked_until: Date | null;
}

const badLogin = () => Errors.invalidCredentials();

/**
 * Admin sign-in: password, then TOTP (mandatory). An admin without MFA gets
 * an enrolment-only session and must set up TOTP before anything else.
 */
@Injectable()
export class AdminAuthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly crypto: AuthCrypto,
    private readonly passwords: PasswordService,
  ) {}

  async settings(): Promise<AdminSecurity> {
    const { rows } = await this.pool.query<{ value: Partial<AdminSecurity> }>(
      `SELECT value FROM app_settings WHERE key = 'admin.security'`,
    );
    return { ...DEFAULTS, ...(rows[0]?.value ?? {}) };
  }

  hashPassword(password: string): Promise<string> {
    return this.passwords.hash(password);
  }

  async login(email: string, password: string, meta: { ip: string; userAgent?: string }) {
    const cfg = await this.settings();
    const { rows } = await this.pool.query<AdminRow>(
      `SELECT id, email, status, password_hash, mfa_enrolled, totp_secret_sealed,
              totp_last_step, failed_logins, locked_until
         FROM admin_users WHERE email = $1`,
      [email.trim()],
    );
    const admin = rows[0];
    const ok = await this.passwords.verify(admin?.password_hash ?? null, password);
    if (!admin || admin.status !== 'active') throw badLogin();
    if (admin.locked_until && admin.locked_until > new Date()) {
      throw Errors.tooMany('ADMIN_LOCKED', 'Too many attempts. Try again later.');
    }
    if (!ok) {
      await this.failed(admin.id, cfg);
      throw badLogin();
    }
    await this.pool.query(
      'UPDATE admin_users SET failed_logins = 0, locked_until = NULL WHERE id = $1',
      [admin.id],
    );
    const stage: AdminStage = admin.mfa_enrolled ? 'pending_mfa' : 'enroll_mfa';
    const token = await this.createSession(admin.id, stage, cfg.pendingMinutes * 60, meta);
    await this.audit(admin.id, 'admin.login.password', meta.ip);
    return { token, stage };
  }

  /** Starts (or restarts) TOTP enrolment for an enrolment-only session. */
  async beginEnrollment(token: string) {
    const s = await this.session(token, ['enroll_mfa']);
    const secret = generateTotpSecret();
    await this.pool.query('UPDATE admin_users SET totp_secret_sealed = $2 WHERE id = $1', [
      s.adminId,
      this.crypto.seal(secret, `admin-totp:${s.adminId}`),
    ]);
    return { secret, otpauthUrl: buildOtpauthUrl(secret, `admin:${s.email}`, 'Minglo Admin') };
  }

  /** Verifies a TOTP code; finishes enrolment or the second sign-in step. */
  async verifyMfa(token: string, code: string, meta: { ip: string; userAgent?: string }) {
    const s = await this.session(token, ['pending_mfa', 'enroll_mfa']);
    const cfg = await this.settings();
    const { rows } = await this.pool.query<AdminRow>(
      `SELECT id, totp_secret_sealed, totp_last_step, failed_logins, locked_until, status
         FROM admin_users WHERE id = $1`,
      [s.adminId],
    );
    const admin = rows[0];
    if (!admin?.totp_secret_sealed)
      throw Errors.forbidden('MFA_SETUP_REQUIRED', 'Set up two-step verification first.');
    if (admin.locked_until && admin.locked_until > new Date()) {
      throw Errors.tooMany('ADMIN_LOCKED', 'Too many attempts. Try again later.');
    }
    const secret = this.crypto.open(admin.totp_secret_sealed, `admin-totp:${s.adminId}`);
    const step = verifyTotp(secret, code, {
      lastUsedStep: admin.totp_last_step === null ? null : Number(admin.totp_last_step),
    });
    if (step === null) {
      await this.failed(s.adminId, cfg);
      throw Errors.invalidCode();
    }
    // Swap the pending session for a fresh active one (new token after the second factor).
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE admin_users SET totp_last_step = $2, mfa_enrolled = true, failed_logins = 0,
                locked_until = NULL, last_login_at = now() WHERE id = $1`,
        [s.adminId, step],
      );
      await client.query('UPDATE admin_sessions SET revoked_at = now() WHERE id = $1', [
        s.sessionId,
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    const active = await this.createSession(s.adminId, 'active', cfg.sessionMaxHours * 3600, meta);
    await this.audit(
      s.adminId,
      s.stage === 'enroll_mfa' ? 'admin.mfa.enrolled' : 'admin.login',
      meta.ip,
    );
    return { token: active, stage: 'active' as const };
  }

  async logout(token: string) {
    await this.pool.query(
      'UPDATE admin_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [this.crypto.tokenHash(token)],
    );
  }

  /** Resolves an active session to the admin, role and permissions; slides the idle window. */
  async authenticate(token: string): Promise<AdminContext> {
    const s = await this.session(token, ['active']);
    const { rows } = await this.pool.query<{ role: string; permissions: string[] }>(
      `SELECT r.key AS role, coalesce(array_agg(p.key) FILTER (WHERE p.key IS NOT NULL), '{}') AS permissions
         FROM admin_users a
         JOIN admin_roles r ON r.id = a.role_id
         LEFT JOIN admin_role_permissions rp ON rp.role_id = r.id
         LEFT JOIN admin_permissions p ON p.id = rp.permission_id
        WHERE a.id = $1 AND a.status = 'active' AND a.mfa_enrolled
        GROUP BY r.key`,
      [s.adminId],
    );
    const row = rows[0];
    if (!row) throw Errors.unauthorized();
    return {
      adminId: s.adminId,
      sessionId: s.sessionId,
      role: row.role,
      permissions: row.permissions,
    };
  }

  async audit(
    adminId: string,
    action: string,
    ip?: string,
    target?: { type: string; id: string },
    metadata: Record<string, unknown> = {},
  ) {
    await this.pool.query(
      `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, metadata, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        adminId,
        action,
        target?.type ?? null,
        target?.id ?? null,
        metadata,
        ip ? this.crypto.ipHash(ip) : null,
      ],
    );
  }

  private async session(token: string, stages: AdminStage[]) {
    if (!token || token.length < 32) throw Errors.unauthorized();
    const cfg = await this.settings();
    const { rows } = await this.pool.query<{
      id: string;
      admin_user_id: string;
      stage: AdminStage;
      email: string;
    }>(
      `UPDATE admin_sessions s SET last_seen_at = now()
         FROM admin_users a
        WHERE s.token_hash = $1 AND a.id = s.admin_user_id AND a.status = 'active'
          AND s.revoked_at IS NULL AND s.expires_at > now()
          AND (s.stage <> 'active' OR s.last_seen_at > now() - make_interval(mins => $2))
        RETURNING s.id, s.admin_user_id, s.stage, a.email`,
      [this.crypto.tokenHash(token), cfg.sessionIdleMinutes],
    );
    const s = rows[0];
    if (!s) throw Errors.unauthorized();
    if (!stages.includes(s.stage)) {
      throw s.stage === 'enroll_mfa'
        ? Errors.forbidden('MFA_SETUP_REQUIRED', 'Set up two-step verification first.')
        : new AppError(403, 'MFA_REQUIRED', 'Enter your two-step verification code.');
    }
    return { sessionId: s.id, adminId: s.admin_user_id, stage: s.stage, email: s.email };
  }

  private async createSession(
    adminId: string,
    stage: AdminStage,
    ttlSeconds: number,
    meta: { ip: string; userAgent?: string },
  ) {
    const token = randomToken(32);
    await this.pool.query(
      `INSERT INTO admin_sessions (admin_user_id, token_hash, stage, ip_hash, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
      [
        adminId,
        this.crypto.tokenHash(token),
        stage,
        this.crypto.ipHash(meta.ip),
        meta.userAgent?.slice(0, 300) ?? null,
        ttlSeconds,
      ],
    );
    return token;
  }

  private async failed(adminId: string, cfg: AdminSecurity) {
    await this.pool.query(
      `UPDATE admin_users
          SET failed_logins = failed_logins + 1,
              locked_until = CASE WHEN failed_logins + 1 >= $2
                                  THEN now() + make_interval(mins => $3) ELSE locked_until END
        WHERE id = $1`,
      [adminId, cfg.maxFailedLogins, cfg.lockMinutes],
    );
  }
}
