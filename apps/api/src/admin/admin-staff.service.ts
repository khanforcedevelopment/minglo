import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import { randomToken } from '@minglo/security/node';
import type { AdminCreateInput } from '@minglo/validation';
import { PasswordService } from '../auth/password.service';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { AdminAuthService } from './admin-auth.service';

const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found.');

/** Admin account management (`admins:manage`) and an admin's own password. */
@Injectable()
export class AdminStaffService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly passwords: PasswordService,
    private readonly auth: AdminAuthService,
  ) {}

  async list() {
    const { rows } = await this.pool.query(
      `SELECT a.id, a.email, a.display_name AS "displayName", r.key AS role, a.status,
              a.mfa_enrolled AS "mfaEnrolled", a.last_login_at AS "lastLoginAt", a.created_at AS "createdAt"
         FROM admin_users a JOIN admin_roles r ON r.id = a.role_id ORDER BY a.created_at`,
    );
    return { items: rows };
  }

  /** Creates an admin with a one-time password, shown once to the creator. */
  async create(by: string, input: AdminCreateInput, ip: string) {
    const password = randomToken(18);
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role_id, password_hash, password_changed_at, created_by)
       SELECT $1, $2, id, $4, now(), $5 FROM admin_roles WHERE key = $3
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [input.email, input.displayName, input.role, await this.passwords.hash(password), by],
    );
    if (!rows[0]) throw Errors.conflict('ADMIN_EXISTS', 'An admin with this email already exists.');
    await this.auth.audit(
      by,
      'admin.created',
      ip,
      { type: 'admin_user', id: rows[0].id },
      { role: input.role },
    );
    return { id: rows[0].id, oneTimePassword: password };
  }

  /** Disable or enable an admin; disabling ends their sessions at once. */
  async setStatus(by: string, id: string, status: 'active' | 'disabled', ip: string) {
    if (id === by) throw Errors.conflict('ADMIN_SELF', 'You cannot change your own account here.');
    await this.lastSuperAdminGuard(id, status === 'disabled');
    const { rowCount } = await this.pool.query(
      `UPDATE admin_users SET status = $2, failed_logins = 0, locked_until = NULL WHERE id = $1`,
      [id, status],
    );
    if (!rowCount) throw notFound();
    if (status === 'disabled') await this.revokeAll(id);
    await this.auth.audit(by, `admin.${status === 'disabled' ? 'disabled' : 'enabled'}`, ip, {
      type: 'admin_user',
      id,
    });
  }

  /** Clears an admin's authenticator (lost phone); they must enrol again at next sign-in. */
  async resetMfa(by: string, id: string, ip: string) {
    if (id === by) throw Errors.conflict('ADMIN_SELF', 'You cannot change your own account here.');
    const { rowCount } = await this.pool.query(
      `UPDATE admin_users SET mfa_enrolled = false, totp_secret_sealed = NULL, totp_last_step = NULL WHERE id = $1`,
      [id],
    );
    if (!rowCount) throw notFound();
    await this.revokeAll(id);
    await this.auth.audit(by, 'admin.mfa.reset', ip, { type: 'admin_user', id });
  }

  async changeOwnPassword(
    adminId: string,
    sessionId: string,
    current: string,
    next: string,
    ip: string,
  ) {
    const { rows } = await this.pool.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM admin_users WHERE id = $1',
      [adminId],
    );
    if (!(await this.passwords.verify(rows[0]?.password_hash ?? null, current))) {
      throw Errors.invalidCredentials();
    }
    await this.pool.query(
      'UPDATE admin_users SET password_hash = $2, password_changed_at = now() WHERE id = $1',
      [adminId, await this.passwords.hash(next)],
    );
    // Other sessions end; this one stays.
    await this.pool.query(
      'UPDATE admin_sessions SET revoked_at = now() WHERE admin_user_id = $1 AND id <> $2 AND revoked_at IS NULL',
      [adminId, sessionId],
    );
    await this.auth.audit(adminId, 'admin.password.changed', ip);
  }

  private async revokeAll(id: string) {
    await this.pool.query(
      'UPDATE admin_sessions SET revoked_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL',
      [id],
    );
  }

  private async lastSuperAdminGuard(id: string, removing: boolean) {
    if (!removing) return;
    const { rows } = await this.pool.query<{ is_super: boolean; others: number }>(
      `SELECT r.key = 'super_admin' AS is_super,
              (SELECT count(*) FROM admin_users a2 JOIN admin_roles r2 ON r2.id = a2.role_id
                WHERE r2.key = 'super_admin' AND a2.status = 'active' AND a2.id <> $1)::int AS others
         FROM admin_users a JOIN admin_roles r ON r.id = a.role_id WHERE a.id = $1`,
      [id],
    );
    if (rows[0]?.is_super && rows[0].others === 0) {
      throw Errors.conflict('LAST_SUPER_ADMIN', 'At least one active Super Admin must remain.');
    }
  }
}
