import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool, withTransaction } from '@minglo/database';
import { normalizeEmail } from '@minglo/security';
import type { AccountStatus, AuthUser } from '@minglo/types';
import type { RegistrationProfileInput } from '@minglo/validation';
import { Errors } from '../common/app-error';
import { API_ENV, PG_POOL } from '../infra/tokens';
import { AuthEventsService } from './auth-events.service';
import { type Queryable, insertOutboxEvent } from './db';
import { SessionService } from './session.service';

/** Version tag recorded with consent. Bump when the legal documents change. */
export const LEGAL_DOCUMENT_VERSION = 'draft-2026-12-03';

export interface UserRecord {
  id: string;
  email: string | null;
  phone: string | null;
  status: AccountStatus;
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnabled: boolean;
  passwordHash: string | null;
  displayName: string | null;
  locale: string;
  createdAt: Date;
}

const USER_SELECT = `
  SELECT u.id, u.email, u.phone_e164, u.status, u.email_verified_at IS NOT NULL AS email_verified,
         u.phone_verified_at IS NOT NULL AS phone_verified, u.mfa_enabled, c.password_hash,
         p.display_name, coalesce(up.locale, 'en') AS locale, u.created_at
    FROM users u
    LEFT JOIN user_credentials c ON c.user_id = u.id
    LEFT JOIN profiles p ON p.user_id = u.id
    LEFT JOIN user_preferences up ON up.user_id = u.id`;

interface UserRow {
  id: string;
  email: string | null;
  phone_e164: string | null;
  status: AccountStatus;
  email_verified: boolean;
  phone_verified: boolean;
  mfa_enabled: boolean;
  password_hash: string | null;
  display_name: string | null;
  locale: string;
  created_at: Date;
}

function toRecord(r: UserRow): UserRecord {
  return {
    id: r.id,
    email: r.email,
    phone: r.phone_e164,
    status: r.status,
    emailVerified: r.email_verified,
    phoneVerified: r.phone_verified,
    mfaEnabled: r.mfa_enabled,
    passwordHash: r.password_hash,
    displayName: r.display_name,
    locale: r.locale,
    createdAt: r.created_at,
  };
}

export interface NewAccountInput {
  email?: string;
  phone?: string;
  passwordHash?: string;
  profile: RegistrationProfileInput;
  status: 'pending_verification' | 'active';
  emailVerified?: boolean;
  identity?: { provider: 'google' | 'apple'; subject: string; email: string | null };
  ipHash: string;
}

@Injectable()
export class AccountService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly sessions: SessionService,
    private readonly events: AuthEventsService,
  ) {}

  async findById(id: string, db: Queryable = this.pool): Promise<UserRecord | null> {
    const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [id]);
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<UserRow>(
      `${USER_SELECT} WHERE u.email_normalized = $1 AND u.status <> 'deleted'`,
      [normalizeEmail(email)],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async findByPhone(phone: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<UserRow>(
      `${USER_SELECT} WHERE u.phone_e164 = $1 AND u.status <> 'deleted'`,
      [phone],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  /**
   * Abandoned sign-ups (never verified, older than 24h) are removed so the
   * email/phone can be registered again by its real owner.
   */
  async releaseStalePending(user: UserRecord | null): Promise<UserRecord | null> {
    if (!user || user.status !== 'pending_verification') return user;
    if (Date.now() - user.createdAt.getTime() < 24 * 3600 * 1000) return user;
    await this.pool.query(`DELETE FROM users WHERE id = $1 AND status = 'pending_verification'`, [
      user.id,
    ]);
    return null;
  }

  async createAccount(tx: Queryable, input: NewAccountInput): Promise<string> {
    const { profile } = input;
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO users (email, email_normalized, phone_e164, date_of_birth, status, email_verified_at, phone_verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULL) RETURNING id`,
      [
        input.email ?? null,
        input.email ? normalizeEmail(input.email) : null,
        input.phone ?? null,
        profile.dateOfBirth,
        input.status,
        input.emailVerified ? new Date() : null,
      ],
    );
    const userId = rows[0]!.id;
    if (input.passwordHash) {
      await tx.query('INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)', [
        userId,
        input.passwordHash,
      ]);
      await tx.query('UPDATE users SET password_changed_at = now() WHERE id = $1', [userId]);
    }
    await tx.query(
      `INSERT INTO profiles (user_id, display_name, gender, country_code, relationship_goal, bio)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        profile.displayName,
        profile.gender,
        profile.countryCode,
        profile.relationshipGoal ?? null,
        profile.bio ?? null,
      ],
    );
    await tx.query(
      `INSERT INTO user_preferences (user_id, interested_in, age_min, age_max, max_distance_km, locale)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId,
        profile.preferences.interestedIn,
        profile.preferences.ageMin,
        profile.preferences.ageMax,
        profile.preferences.maxDistanceKm,
        profile.locale ?? 'en',
      ],
    );
    if (profile.interests?.length) {
      await tx.query(
        `INSERT INTO user_interests (user_id, interest_id)
         SELECT $1, id FROM interests WHERE slug = ANY($2::text[]) AND is_active
         ON CONFLICT DO NOTHING`,
        [userId, profile.interests],
      );
    }
    // Consent: terms + privacy policy + explicit 18+ confirmation, append-only.
    await tx.query(
      `INSERT INTO consent_records (user_id, consent_type, document_version, granted, ip_hash)
       SELECT $1, t, $2, true, $3 FROM unnest(ARRAY['terms', 'privacy', 'age_confirmation']) AS t`,
      [userId, LEGAL_DOCUMENT_VERSION, input.ipHash],
    );
    if (input.identity) {
      await tx.query(
        `INSERT INTO auth_identities (user_id, provider, provider_subject, email) VALUES ($1, $2, $3, $4)`,
        [userId, input.identity.provider, input.identity.subject, input.identity.email],
      );
    }
    return userId;
  }

  async activate(tx: Queryable, userId: string, verified: 'email' | 'sms'): Promise<void> {
    await tx.query(
      `UPDATE users
          SET status = CASE WHEN status = 'pending_verification' THEN 'active'::account_status ELSE status END,
              email_verified_at = CASE WHEN $2 = 'email' THEN coalesce(email_verified_at, now()) ELSE email_verified_at END,
              phone_verified_at = CASE WHEN $2 = 'sms' THEN coalesce(phone_verified_at, now()) ELSE phone_verified_at END
        WHERE id = $1`,
      [userId, verified],
    );
  }

  /**
   * Blocks sign-in for suspended/banned/deleted accounts. Expired suspensions
   * are lifted automatically here so users are not locked out forever.
   */
  async assertCanSignIn(user: UserRecord): Promise<void> {
    if (user.status === 'deleted') throw Errors.invalidCredentials();
    if (user.status !== 'suspended' && user.status !== 'banned') return;
    const { rows } = await this.pool.query<{ kind: string; ends_at: Date | null }>(
      `SELECT kind, ends_at FROM account_suspensions
        WHERE user_id = $1 AND lifted_at IS NULL AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
        ORDER BY (kind = 'ban') DESC, ends_at DESC NULLS FIRST LIMIT 1`,
      [user.id],
    );
    const active = rows[0];
    if (!active) {
      await this.liftExpired(user.id);
      user.status = 'active';
      return;
    }
    if (active.kind === 'ban') {
      throw Errors.forbidden('ACCOUNT_BANNED', 'This account has been permanently banned.');
    }
    throw Errors.forbidden('ACCOUNT_SUSPENDED', 'This account is temporarily suspended.', {
      until: active.ends_at?.toISOString() ?? null,
    });
  }

  private async liftExpired(userId: string) {
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `UPDATE account_suspensions SET lifted_at = now() WHERE user_id = $1 AND lifted_at IS NULL AND ends_at <= now()`,
        [userId],
      );
      await tx.query(`UPDATE users SET status = 'active' WHERE id = $1 AND status = 'suspended'`, [
        userId,
      ]);
    });
    await this.sessions.unblockUserTokens(userId);
    await this.events.record({ type: 'unsuspended', userId, detail: { automatic: true } });
  }

  /**
   * Suspends or bans an account and revokes every session immediately.
   * Exposed to the admin dashboard once admin authentication ships (Phase 13).
   */
  async suspend(input: {
    userId: string;
    kind: 'suspension' | 'ban';
    reasonCode: string;
    endsAt?: Date | null;
    note?: string;
    adminId?: string | null;
  }): Promise<void> {
    if (input.kind === 'suspension' && !input.endsAt)
      throw new Error('Suspensions need an end time');
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `INSERT INTO account_suspensions (user_id, kind, reason_code, note, ends_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          input.userId,
          input.kind,
          input.reasonCode,
          input.note ?? null,
          input.kind === 'ban' ? null : input.endsAt,
          input.adminId ?? null,
        ],
      );
      await tx.query(`UPDATE users SET status = $2 WHERE id = $1 AND status <> 'deleted'`, [
        input.userId,
        input.kind === 'ban' ? 'banned' : 'suspended',
      ]);
      await this.sessions.revokeAll(input.userId, 'suspended', undefined, tx);
    });
    await this.sessions.blockUserTokens(input.userId);
    await this.events.record({
      type: 'suspended',
      userId: input.userId,
      detail: { kind: input.kind, reason: input.reasonCode },
    });
  }

  async unsuspend(userId: string, adminId?: string | null): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `UPDATE account_suspensions SET lifted_at = now(), lifted_by = $2 WHERE user_id = $1 AND lifted_at IS NULL`,
        [userId, adminId ?? null],
      );
      await tx.query(
        `UPDATE users SET status = 'active' WHERE id = $1 AND status IN ('suspended', 'banned')`,
        [userId],
      );
    });
    await this.sessions.unblockUserTokens(userId);
    await this.events.record({ type: 'unsuspended', userId, detail: { automatic: false } });
  }

  async toAuthUser(userId: string): Promise<AuthUser> {
    const { rows } = await this.pool.query<{
      id: string;
      status: AccountStatus;
      display_name: string | null;
      email: string | null;
      phone_e164: string | null;
      email_verified: boolean;
      phone_verified: boolean;
      mfa_enabled: boolean;
      has_password: boolean;
      providers: Array<'google' | 'apple'>;
      deletion_scheduled_for: Date | null;
    }>(
      `SELECT u.id, u.status, p.display_name, u.email, u.phone_e164,
              u.email_verified_at IS NOT NULL AS email_verified, u.phone_verified_at IS NOT NULL AS phone_verified,
              u.mfa_enabled, EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id = u.id) AS has_password,
              coalesce((SELECT array_agg(provider ORDER BY provider) FROM auth_identities i WHERE i.user_id = u.id), '{}') AS providers,
              (SELECT scheduled_for FROM account_deletion_requests d
                WHERE d.user_id = u.id AND d.status = 'scheduled' LIMIT 1) AS deletion_scheduled_for
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    const r = rows[0];
    if (!r) throw Errors.unauthorized();
    return {
      id: r.id,
      status: r.status,
      displayName: r.display_name,
      email: r.email,
      phone: r.phone_e164,
      emailVerified: r.email_verified,
      phoneVerified: r.phone_verified,
      mfaEnabled: r.mfa_enabled,
      hasPassword: r.has_password,
      linkedProviders: r.providers,
      deletionScheduledFor: r.deletion_scheduled_for?.toISOString() ?? null,
    };
  }

  /* ------------------------------ account deletion ------------------------------ */

  async scheduleDeletion(userId: string, keepSessionId: string, reason?: string): Promise<Date> {
    const scheduledFor = await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ scheduled_for: Date }>(
        `INSERT INTO account_deletion_requests (user_id, source, status, scheduled_for)
         VALUES ($1, 'app', 'scheduled', now() + make_interval(days => $2))
         ON CONFLICT (user_id) WHERE user_id IS NOT NULL AND status IN ('pending', 'verified', 'scheduled')
         DO UPDATE SET status = 'scheduled'
         RETURNING scheduled_for`,
        [userId, this.env.ACCOUNT_DELETION_GRACE_DAYS],
      );
      await insertOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: userId,
        eventType: 'account.deletion_scheduled',
        payload: { userId, scheduledFor: rows[0]!.scheduled_for.toISOString() },
      });
      return rows[0]!.scheduled_for;
    });
    await this.sessions.revokeAll(userId, 'deleted', keepSessionId);
    await this.events.record({
      type: 'deletion_requested',
      userId,
      detail: reason ? { reason } : {},
    });
    return scheduledFor;
  }

  async cancelDeletion(userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE account_deletion_requests SET status = 'cancelled', cancelled_at = now()
        WHERE user_id = $1 AND status IN ('pending', 'verified', 'scheduled')`,
      [userId],
    );
    if (rowCount) await this.events.record({ type: 'deletion_cancelled', userId });
    return (rowCount ?? 0) > 0;
  }
}
