import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import {
  buildOtpauthUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  verifyTotp,
} from '@minglo/security/node';
import type { RecoveryCodesResponse, TotpSetupResponse } from '@minglo/types';
import { Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { AuthCrypto } from './auth-crypto.service';
import { AuthEventsService } from './auth-events.service';
import { SessionService } from './session.service';

/** Optional TOTP multi-factor authentication with single-use recovery codes. */
@Injectable()
export class MfaService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly crypto: AuthCrypto,
    private readonly sessions: SessionService,
    private readonly events: AuthEventsService,
  ) {}

  async beginSetup(userId: string, accountLabel: string): Promise<TotpSetupResponse> {
    const { rows } = await this.pool.query<{ enabled: boolean }>(
      'SELECT enabled_at IS NOT NULL AS enabled FROM mfa_factors WHERE user_id = $1',
      [userId],
    );
    if (rows[0]?.enabled)
      throw Errors.conflict('MFA_ALREADY_ENABLED', 'Two-step verification is already on.');
    const secret = generateTotpSecret();
    await this.pool.query(
      `INSERT INTO mfa_factors (user_id, secret_sealed) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, created_at = now(), last_used_step = NULL`,
      [userId, this.crypto.seal(secret, `totp:${userId}`)],
    );
    return { secret, otpauthUrl: buildOtpauthUrl(secret, accountLabel) };
  }

  async enable(
    userId: string,
    code: string,
    currentSessionId: string,
  ): Promise<RecoveryCodesResponse> {
    const factor = await this.loadFactor(userId);
    if (!factor) throw Errors.conflict('MFA_SETUP_REQUIRED', 'Start two-step setup first.');
    if (factor.enabled)
      throw Errors.conflict('MFA_ALREADY_ENABLED', 'Two-step verification is already on.');
    const step = verifyTotp(factor.secret, code, { lastUsedStep: factor.lastUsedStep });
    if (step === null) throw Errors.invalidCode();
    const codes = generateRecoveryCodes();
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        'UPDATE mfa_factors SET enabled_at = now(), last_used_step = $2 WHERE user_id = $1',
        [userId, step],
      );
      await tx.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [userId]);
      await this.replaceRecoveryCodes(tx, userId, codes);
    });
    await this.sessions.revokeAll(userId, 'mfa_changed', currentSessionId);
    await this.events.record({ type: 'mfa_enabled', userId });
    return { recoveryCodes: codes };
  }

  async disable(userId: string, code: string, currentSessionId: string): Promise<void> {
    if (!(await this.verifyAny(userId, code))) throw Errors.invalidCode();
    await withTransaction(this.pool, async (tx) => {
      await tx.query('DELETE FROM mfa_factors WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
      await tx.query('UPDATE users SET mfa_enabled = false WHERE id = $1', [userId]);
    });
    await this.sessions.revokeAll(userId, 'mfa_changed', currentSessionId);
    await this.events.record({ type: 'mfa_disabled', userId });
  }

  async regenerateRecoveryCodes(userId: string, code: string): Promise<RecoveryCodesResponse> {
    const factor = await this.loadFactor(userId);
    if (!factor?.enabled) throw Errors.conflict('MFA_NOT_ENABLED', 'Two-step verification is off.');
    if (!(await this.verifyTotpAndRecord(userId, code))) throw Errors.invalidCode();
    const codes = generateRecoveryCodes();
    await withTransaction(this.pool, (tx) => this.replaceRecoveryCodes(tx, userId, codes));
    return { recoveryCodes: codes };
  }

  /** Accepts a TOTP code (replay-protected) or an unused recovery code. */
  async verifyAny(userId: string, codeOrRecovery: string): Promise<boolean> {
    if (/^\d{6}$/.test(codeOrRecovery)) return this.verifyTotpAndRecord(userId, codeOrRecovery);
    return this.consumeRecoveryCode(userId, codeOrRecovery);
  }

  private async verifyTotpAndRecord(userId: string, code: string): Promise<boolean> {
    const factor = await this.loadFactor(userId);
    if (!factor?.enabled) return false;
    const step = verifyTotp(factor.secret, code, { lastUsedStep: factor.lastUsedStep });
    if (step === null) return false;
    // Conditional update makes concurrent replays of the same code fail.
    const { rowCount } = await this.pool.query(
      `UPDATE mfa_factors SET last_used_step = $2
        WHERE user_id = $1 AND (last_used_step IS NULL OR last_used_step < $2)`,
      [userId, step],
    );
    return (rowCount ?? 0) > 0;
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const hash = this.crypto.recoveryCodeHash(userId, normalizeRecoveryCode(code));
    const { rowCount } = await this.pool.query(
      `UPDATE mfa_recovery_codes SET used_at = now()
        WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
      [userId, hash],
    );
    return (rowCount ?? 0) > 0;
  }

  private async replaceRecoveryCodes(
    tx: { query: Pool['query'] },
    userId: string,
    codes: string[],
  ) {
    await tx.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
    await tx.query(
      `INSERT INTO mfa_recovery_codes (user_id, code_hash) SELECT $1, unnest($2::text[])`,
      [userId, codes.map((c) => this.crypto.recoveryCodeHash(userId, normalizeRecoveryCode(c)))],
    );
  }

  private async loadFactor(userId: string) {
    const { rows } = await this.pool.query<{
      secret_sealed: string;
      enabled: boolean;
      last_used_step: string | null;
    }>(
      'SELECT secret_sealed, enabled_at IS NOT NULL AS enabled, last_used_step FROM mfa_factors WHERE user_id = $1',
      [userId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      secret: this.crypto.open(r.secret_sealed, `totp:${userId}`),
      enabled: r.enabled,
      lastUsedStep: r.last_used_step === null ? null : Number(r.last_used_step),
    };
  }
}
