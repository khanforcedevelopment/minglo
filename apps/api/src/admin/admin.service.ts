import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import type { Redis } from 'ioredis';
import type {
  AdminFlagUpdateInput,
  AdminSuspendInput,
  AdminUserSearchInput,
} from '@minglo/validation';
import { APP_CONFIG_CACHE_KEY } from '../app-config/app-config.service';
import { AccountService } from '../auth/account.service';
import { AppError } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { AdminAuthService } from './admin-auth.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found.');

/** Dashboard reads and actions. Every change is written to the admin audit log. */
@Injectable()
export class AdminService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly accounts: AccountService,
    private readonly auth: AdminAuthService,
  ) {}

  /** Aggregated counts only; no personal data. Synthetic accounts are left out. */
  async dashboard() {
    const { rows } = await this.pool.query(`
      SELECT
        (SELECT count(*) FROM users WHERE NOT is_synthetic AND status <> 'deleted')::int AS "totalUsers",
        (SELECT count(*) FROM users WHERE NOT is_synthetic AND created_at > now() - interval '1 day')::int AS "newUsers24h",
        (SELECT count(*) FROM users WHERE NOT is_synthetic AND last_active_at > now() - interval '1 day')::int AS "activeUsers24h",
        (SELECT count(*) FROM users WHERE status IN ('suspended', 'banned'))::int AS "restrictedUsers",
        (SELECT count(*) FROM user_reports WHERE status IN ('open', 'reviewing'))::int AS "openReports",
        (SELECT count(*) FROM membership_grants WHERE revoked_at IS NULL AND (ends_at IS NULL OR ends_at > now()))::int AS "activeMemberships"`);
    return rows[0];
  }

  async searchUsers(input: AdminUserSearchInput) {
    const q = input.q?.trim() ?? '';
    const params: unknown[] = [];
    const where: string[] = [];
    if (q) {
      if (UUID_RE.test(q)) {
        params.push(q);
        where.push(`u.id = $${params.length}`);
      } else if (q.includes('@')) {
        params.push(q);
        where.push(`u.email = $${params.length}`);
      } else {
        params.push(`${q.replace(/[%_\\]/g, '\\$&')}%`);
        where.push(`p.display_name ILIKE $${params.length}`);
      }
    }
    if (input.status) {
      params.push(input.status);
      where.push(`u.status = $${params.length}`);
    }
    if (input.cursor && UUID_RE.test(input.cursor)) {
      params.push(input.cursor);
      where.push(`u.id < $${params.length}`);
    }
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.status, u.is_synthetic AS "isSynthetic", u.created_at AS "createdAt",
              u.last_active_at AS "lastActiveAt", p.display_name AS "displayName", p.country_code AS country
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY u.id DESC LIMIT 26`,
      params,
    );
    const items = rows.slice(0, 25);
    return { items, nextCursor: rows.length > 25 ? items[items.length - 1]?.id : null };
  }

  async user(adminId: string, userId: string, ip: string) {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.email, u.status, u.is_synthetic AS "isSynthetic", u.created_at AS "createdAt",
              u.last_active_at AS "lastActiveAt", u.email_verified_at IS NOT NULL AS "emailVerified",
              u.phone_verified_at IS NOT NULL AS "phoneVerified",
              p.display_name AS "displayName", p.country_code AS country, p.city,
              (SELECT count(*) FROM user_reports r WHERE r.reported_id = u.id)::int AS "reportsAgainst",
              (SELECT coalesce(json_agg(s ORDER BY s.created_at DESC), '[]') FROM (
                 SELECT kind, reason_code AS "reasonCode", ends_at AS "endsAt", lifted_at AS "liftedAt", created_at
                   FROM account_suspensions WHERE user_id = u.id) s) AS suspensions
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    if (!rows[0]) throw notFound();
    // Viewing a member's details is itself audited.
    await this.auth.audit(adminId, 'user.viewed', ip, { type: 'user', id: userId });
    return rows[0];
  }

  async suspend(adminId: string, userId: string, input: AdminSuspendInput, ip: string) {
    await this.exists(userId);
    await this.accounts.suspend({
      userId,
      kind: input.kind,
      reasonCode: input.reasonCode,
      endsAt:
        input.kind === 'suspension' ? new Date(Date.now() + (input.days ?? 1) * 86_400_000) : null,
      note: input.note,
      adminId,
    });
    await this.auth.audit(
      adminId,
      `user.${input.kind === 'ban' ? 'banned' : 'suspended'}`,
      ip,
      { type: 'user', id: userId },
      { reasonCode: input.reasonCode, days: input.days ?? null },
    );
  }

  async unsuspend(adminId: string, userId: string, ip: string) {
    await this.exists(userId);
    await this.accounts.unsuspend(userId, adminId);
    await this.auth.audit(adminId, 'user.restored', ip, { type: 'user', id: userId });
  }

  async reports(cursor?: string) {
    const params: unknown[] = [];
    let after = '';
    if (cursor && UUID_RE.test(cursor)) {
      params.push(cursor);
      after = `AND r.id > $1`;
    }
    const { rows } = await this.pool.query(
      `SELECT r.id, r.reporter_id AS "reporterId", r.reported_id AS "reportedId", r.reason, r.details,
              r.context, r.status, r.created_at AS "createdAt",
              (SELECT count(*) FROM user_reports x WHERE x.reported_id = r.reported_id)::int AS "totalAgainst"
         FROM user_reports r WHERE r.status IN ('open', 'reviewing') ${after}
        ORDER BY r.id LIMIT 26`,
      params,
    );
    const items = rows.slice(0, 25);
    return { items, nextCursor: rows.length > 25 ? items[items.length - 1]?.id : null };
  }

  async decideReport(adminId: string, reportId: string, status: string, ip: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE user_reports SET status = $2, resolved_at = CASE WHEN $2 = 'reviewing' THEN NULL ELSE now() END
        WHERE id = $1`,
      [reportId, status],
    );
    if (!rowCount) throw notFound();
    await this.auth.audit(adminId, `report.${status}`, ip, { type: 'user_report', id: reportId });
  }

  async auditLog(cursor?: string) {
    const params: unknown[] = [];
    let before = '';
    if (cursor && /^\d+$/.test(cursor)) {
      params.push(cursor);
      before = 'WHERE l.id < $1';
    }
    const { rows } = await this.pool.query(
      `SELECT l.id::text, l.action, l.target_type AS "targetType", l.target_id AS "targetId", l.metadata,
              l.created_at AS "createdAt", a.email AS "adminEmail"
         FROM admin_audit_logs l LEFT JOIN admin_users a ON a.id = l.admin_user_id
        ${before} ORDER BY l.id DESC LIMIT 51`,
      params,
    );
    const items = rows.slice(0, 50);
    return { items, nextCursor: rows.length > 50 ? items[items.length - 1]?.id : null };
  }

  /** Feature flags and settings. Secrets never live in `app_settings`, so all of it can be shown. */
  async config() {
    const [flags, settings] = await Promise.all([
      this.pool.query(
        `SELECT key, enabled, description, allowed_countries AS "allowedCountries", updated_at AS "updatedAt"
           FROM feature_flags ORDER BY key`,
      ),
      this.pool.query(
        `SELECT key, value, description, is_public AS "isPublic", updated_at AS "updatedAt"
           FROM app_settings ORDER BY key`,
      ),
    ]);
    return { flags: flags.rows, settings: settings.rows };
  }

  async updateFlag(adminId: string, key: string, input: AdminFlagUpdateInput, ip: string) {
    const { rows } = await this.pool.query<{ enabled: boolean; allowed_countries: string[] }>(
      `SELECT enabled, allowed_countries FROM feature_flags WHERE key = $1`,
      [key],
    );
    const before = rows[0];
    if (!before) throw notFound();
    await this.pool.query(
      `UPDATE feature_flags SET enabled = coalesce($2, enabled),
              allowed_countries = coalesce($3, allowed_countries), updated_by = $4
        WHERE key = $1`,
      [key, input.enabled ?? null, input.allowedCountries ?? null, adminId],
    );
    await this.redis.del(APP_CONFIG_CACHE_KEY).catch(() => undefined);
    await this.auth.audit(
      adminId,
      'config.flag.updated',
      ip,
      { type: 'feature_flag', id: key },
      {
        before: { enabled: before.enabled, allowedCountries: before.allowed_countries },
        after: input,
      },
    );
  }

  private async exists(userId: string) {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM users WHERE id = $1 AND status <> 'deleted'`,
      [userId],
    );
    if (!rowCount) throw notFound();
  }
}
