import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import type { Logger } from '@minglo/observability';
import { LOGGER, PG_POOL } from '../infra/tokens';
import type { Queryable } from './db';

export type AuthEventType =
  | 'register'
  | 'login_success'
  | 'login_failure'
  | 'login_locked'
  | 'otp_sent'
  | 'otp_failed'
  | 'mfa_challenge'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'refresh_reuse'
  | 'logout'
  | 'session_revoked'
  | 'password_changed'
  | 'password_reset'
  | 'suspicious_login'
  | 'social_login'
  | 'contact_changed'
  | 'deletion_requested'
  | 'deletion_cancelled'
  | 'registration_blocked'
  | 'suspended'
  | 'unsuspended';

export interface AuthEventInput {
  type: AuthEventType;
  userId?: string | null;
  identifierHash?: string | null;
  ipHash?: string | null;
  country?: string | null;
  deviceId?: string | null;
  riskScore?: number | null;
  detail?: Record<string, unknown>;
}

/** Append-only security log. Failures to write are logged, never thrown to the user. */
@Injectable()
export class AuthEventsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async record(event: AuthEventInput, db: Queryable = this.pool): Promise<void> {
    try {
      await db.query(
        `INSERT INTO auth_events (user_id, event_type, identifier_hash, ip_hash, country, device_id, risk_score, detail)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          event.userId ?? null,
          event.type,
          event.identifierHash ?? null,
          event.ipHash ?? null,
          event.country ?? null,
          event.deviceId ?? null,
          event.riskScore ?? null,
          JSON.stringify(event.detail ?? {}),
        ],
      );
    } catch (err) {
      if (db !== this.pool) throw err; // inside a transaction the caller decides
      this.logger.error(
        { err: (err as Error).message, type: event.type },
        'auth event write failed',
      );
    }
  }
}
