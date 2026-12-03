import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool, withTransaction } from '@minglo/database';
import { maskEmail, maskPhone } from '@minglo/security';
import { generateNumericCode, safeEqualHex } from '@minglo/security/node';
import type { OtpChallengeInfo, OtpChannel, OtpPurpose } from '@minglo/types';
import { Errors } from '../common/app-error';
import { API_ENV, PG_POOL } from '../infra/tokens';
import { AuthCrypto } from './auth-crypto.service';
import { type Queryable, insertOutboxEvent } from './db';
import { RiskService } from './risk.service';

export interface CreateChallengeInput {
  userId: string | null;
  purpose: OtpPurpose;
  channel: OtpChannel;
  destination: string;
  ip: string;
  locale?: string;
  context?: Record<string, unknown>;
  /** New contact value awaiting verification (sealed at rest). */
  pendingValue?: string;
}

export interface VerifiedChallenge {
  id: string;
  userId: string | null;
  purpose: OtpPurpose;
  channel: OtpChannel;
  context: Record<string, unknown>;
  pendingValue: string | null;
}

const PER_DESTINATION_PER_HOUR = 5;
const PER_IP_PER_HOUR = 30;

/**
 * One-time codes for registration, login, step-up, recovery and contact
 * verification. Codes are HMAC-hashed and bound to their challenge; delivery
 * happens asynchronously via the outbox with the destination and code sealed.
 */
@Injectable()
export class OtpService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly crypto: AuthCrypto,
    private readonly risk: RiskService,
  ) {}

  private get echoCodes(): boolean {
    return this.env.APP_ENV === 'development' && this.env.OTP_DEV_ECHO;
  }

  mask(channel: OtpChannel, destination: string): string {
    return channel === 'email' ? maskEmail(destination) : maskPhone(destination);
  }

  private async enforceSendLimits(destinationHash: string, ip: string) {
    await this.risk.enforce(
      `otp:dest:${destinationHash}`,
      PER_DESTINATION_PER_HOUR,
      3600,
      'OTP_RATE_LIMITED',
    );
    await this.risk.enforce(
      `otp:ip:${this.crypto.ipHash(ip)}`,
      PER_IP_PER_HOUR,
      3600,
      'OTP_RATE_LIMITED',
    );
  }

  private info(
    input: { id: string; purpose: OtpPurpose; channel: OtpChannel; destination: string },
    code: string | null,
    now = new Date(),
  ): OtpChallengeInfo {
    return {
      challengeId: input.id,
      purpose: input.purpose,
      channel: input.channel,
      destination: this.mask(input.channel, input.destination),
      expiresAt: new Date(now.getTime() + this.env.OTP_TTL_SECONDS * 1000).toISOString(),
      resendAvailableAt: new Date(now.getTime() + this.env.OTP_RESEND_SECONDS * 1000).toISOString(),
      ...(this.echoCodes && code ? { devCode: code } : {}),
    };
  }

  async create(input: CreateChallengeInput, db: Queryable = this.pool): Promise<OtpChallengeInfo> {
    const destinationHash = this.crypto.identifierHash(input.channel, input.destination);
    await this.enforceSendLimits(destinationHash, input.ip);

    const id = randomUUID();
    const code = generateNumericCode(6);
    await db.query(
      `INSERT INTO otp_challenges
         (id, user_id, purpose, channel, destination_hash, pending_value_sealed, code_hash, context, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9))`,
      [
        id,
        input.userId,
        input.purpose,
        input.channel,
        destinationHash,
        input.pendingValue ? this.crypto.seal(input.pendingValue, id) : null,
        this.crypto.otpHash(id, code),
        JSON.stringify(input.context ?? {}),
        this.env.OTP_TTL_SECONDS,
      ],
    );
    await this.enqueueDelivery(db, id, input, code);
    return this.info({ id, ...input }, code);
  }

  /**
   * Enumeration-resistant response for unknown accounts: looks exactly like a
   * real challenge, still rate limited, but nothing is stored or sent.
   */
  async decoy(input: Pick<CreateChallengeInput, 'purpose' | 'channel' | 'destination' | 'ip'>) {
    const destinationHash = this.crypto.identifierHash(input.channel, input.destination);
    await this.enforceSendLimits(destinationHash, input.ip);
    return this.info({ id: randomUUID(), ...input }, null);
  }

  private async enqueueDelivery(
    db: Queryable,
    challengeId: string,
    input: Pick<CreateChallengeInput, 'channel' | 'destination' | 'purpose' | 'locale'>,
    code: string,
  ) {
    const sealed = this.crypto.seal(
      JSON.stringify({
        to: input.destination,
        code,
        purpose: input.purpose,
        locale: input.locale ?? 'en',
      }),
      challengeId,
    );
    await insertOutboxEvent(db, {
      aggregateType: 'otp_challenge',
      aggregateId: challengeId,
      eventType: 'otp.delivery.requested',
      payload: { challengeId, channel: input.channel, sealed },
    });
  }

  /**
   * Verifies and consumes a code in its own transaction so failed attempts are
   * always counted, even when the caller's follow-up work fails.
   */
  async verify(
    challengeId: string,
    code: string,
    allowed: OtpPurpose[],
  ): Promise<VerifiedChallenge> {
    return withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        user_id: string | null;
        purpose: OtpPurpose;
        channel: OtpChannel;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        context: Record<string, unknown>;
        pending_value_sealed: string | null;
        expired: boolean;
        consumed: boolean;
      }>(
        `SELECT id, user_id, purpose, channel, code_hash, attempts, max_attempts, context,
                pending_value_sealed, expires_at <= now() AS expired, consumed_at IS NOT NULL AS consumed
           FROM otp_challenges WHERE id = $1 FOR UPDATE`,
        [challengeId],
      );
      const row = rows[0];
      if (!row || !allowed.includes(row.purpose) || row.expired || row.consumed) {
        throw Errors.invalidCode();
      }
      if (row.attempts >= row.max_attempts) {
        throw Errors.tooMany(
          'OTP_ATTEMPTS_EXCEEDED',
          'Too many incorrect codes. Request a new code.',
        );
      }
      if (!safeEqualHex(row.code_hash, this.crypto.otpHash(row.id, code))) {
        // The attempt is counted in the catch below (this transaction rolls back).
        throw Errors.invalidCode(row.max_attempts - row.attempts - 1);
      }
      await tx.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [row.id]);
      return {
        id: row.id,
        userId: row.user_id,
        purpose: row.purpose,
        channel: row.channel,
        context: row.context,
        pendingValue: row.pending_value_sealed
          ? this.crypto.open(row.pending_value_sealed, row.id)
          : null,
      };
    }).catch(async (err: unknown) => {
      // withTransaction rolls back on throw; persist the attempt counter separately.
      if ((err as { code?: string }).code === 'INVALID_CODE') {
        await this.pool.query(
          `UPDATE otp_challenges SET attempts = LEAST(attempts + 1, max_attempts)
            WHERE id = $1 AND consumed_at IS NULL`,
          [challengeId],
        );
      }
      throw err;
    });
  }

  /** Sends a fresh code for an open challenge, respecting resend spacing and caps. */
  async resend(
    challengeId: string,
    ip: string,
    destination: (userId: string | null, row: ResendRow) => Promise<string | null>,
  ) {
    const { rows } = await this.pool.query<ResendRow>(
      `SELECT id, user_id, purpose, channel, sends, pending_value_sealed, context,
              extract(epoch FROM (last_sent_at + make_interval(secs => $2) - now()))::int AS wait_seconds,
              expires_at <= now() AS expired, consumed_at IS NOT NULL AS consumed
         FROM otp_challenges WHERE id = $1`,
      [challengeId, this.env.OTP_RESEND_SECONDS],
    );
    const row = rows[0];
    if (!row || row.expired || row.consumed) {
      // Unknown or decoy challenge: same shape as success, nothing sent.
      return this.info(
        {
          id: challengeId,
          purpose: row?.purpose ?? 'login',
          channel: row?.channel ?? 'sms',
          destination: '',
        },
        null,
      );
    }
    if (row.wait_seconds > 0) {
      throw Errors.tooMany(
        'OTP_RESEND_TOO_SOON',
        'Please wait before requesting another code.',
        row.wait_seconds,
      );
    }
    if (row.sends >= this.env.OTP_MAX_SENDS) {
      throw Errors.tooMany(
        'OTP_RATE_LIMITED',
        'Too many codes requested. Please start again later.',
      );
    }
    const to = row.pending_value_sealed
      ? this.crypto.open(row.pending_value_sealed, row.id)
      : await destination(row.user_id, row);
    if (!to) throw Errors.invalidCode();
    await this.enforceSendLimits(this.crypto.identifierHash(row.channel, to), ip);

    const code = generateNumericCode(6);
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `UPDATE otp_challenges
            SET code_hash = $2, sends = sends + 1, attempts = 0, last_sent_at = now(),
                expires_at = now() + make_interval(secs => $3)
          WHERE id = $1`,
        [row.id, this.crypto.otpHash(row.id, code), this.env.OTP_TTL_SECONDS],
      );
      await this.enqueueDelivery(
        tx,
        row.id,
        {
          channel: row.channel,
          destination: to,
          purpose: row.purpose,
          locale: row.context.locale as string | undefined,
        },
        code,
      );
    });
    return this.info(
      { id: row.id, purpose: row.purpose, channel: row.channel, destination: to },
      code,
    );
  }
}

export interface ResendRow {
  id: string;
  user_id: string | null;
  purpose: OtpPurpose;
  channel: OtpChannel;
  sends: number;
  pending_value_sealed: string | null;
  context: Record<string, unknown>;
  wait_seconds: number;
  expired: boolean;
  consumed: boolean;
}
