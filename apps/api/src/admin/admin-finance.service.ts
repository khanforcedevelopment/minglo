import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { AdminCoinAdjustInput } from '@minglo/validation';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { AdminAuthService } from './admin-auth.service';

/** Finance console: purchases, gifts, fraud flags and audited coin adjustments. */
@Injectable()
export class AdminFinanceService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly auth: AdminAuthService,
  ) {}

  async overview() {
    const [totals, flags, adjustments] = await Promise.all([
      this.pool.query(`
        SELECT
          (SELECT count(*) FROM coin_purchases WHERE purchased_at > now() - interval '30 days' AND environment = 'production')::int AS "purchases30d",
          (SELECT coalesce(sum(price_usd), 0) FROM coin_purchases WHERE purchased_at > now() - interval '30 days' AND environment = 'production' AND status = 'credited')::float AS "coinRevenueUsd30d",
          (SELECT count(*) FROM coin_purchases WHERE refunded_at > now() - interval '30 days')::int AS "refunds30d",
          (SELECT count(*) FROM gift_transactions WHERE created_at > now() - interval '30 days')::int AS "gifts30d",
          (SELECT count(*) FROM coin_wallets WHERE frozen_at IS NOT NULL)::int AS "frozenWallets"`),
      this.pool.query(
        `SELECT id, user_id AS "userId", kind, details, created_at AS "createdAt"
           FROM coin_fraud_flags WHERE resolved_at IS NULL ORDER BY created_at LIMIT 50`,
      ),
      this.pool.query(
        `SELECT j.id, j.user_id AS "userId", j.delta::int, j.reason, j.created_at AS "createdAt", a.email AS "adminEmail"
           FROM coin_admin_adjustments j JOIN admin_users a ON a.id = j.admin_id
          ORDER BY j.created_at DESC LIMIT 20`,
      ),
    ]);
    return { totals: totals.rows[0], openFlags: flags.rows, adjustments: adjustments.rows };
  }

  async adjust(adminId: string, input: AdminCoinAdjustInput, ip: string) {
    const exists = await this.pool.query(
      `SELECT 1 FROM users WHERE id = $1 AND status <> 'deleted'`,
      [input.userId],
    );
    if (!exists.rowCount) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    const reason = input.reason.trim();
    const row = await withTransaction(this.pool, async (q) => {
      const res = await q
        .query<{ ledger_id: string; balance: string }>(
          `SELECT * FROM apply_coin_delta($1, $2, 'admin_adjustment', 'admin', $3, $4, $5)`,
          [input.userId, input.delta, adminId, `admin:${randomUUID()}`, reason],
        )
        .catch((err: Error & { code?: string }) => {
          if (err.code === 'MC001') {
            throw Errors.conflict('INSUFFICIENT_COINS', 'That would take the balance below zero.');
          }
          if (err.code === 'MC002') {
            throw Errors.forbidden('WALLET_FROZEN', 'This wallet is frozen.');
          }
          throw err;
        });
      const r = res.rows[0]!;
      await q.query(
        `INSERT INTO coin_admin_adjustments (user_id, admin_id, delta, reason, ledger_id) VALUES ($1, $2, $3, $4, $5)`,
        [input.userId, adminId, input.delta, reason, r.ledger_id],
      );
      return r;
    });
    await this.auth.audit(
      adminId,
      'coins.adjust',
      ip,
      { type: 'user', id: input.userId },
      {
        delta: input.delta,
        reason,
        ledgerId: String(row.ledger_id),
      },
    );
    return { balance: Number(row.balance) };
  }

  async resolveFlag(adminId: string, flagId: string, ip: string) {
    const { rowCount } = await this.pool.query(
      `UPDATE coin_fraud_flags SET resolved_at = now(), resolved_by = $2 WHERE id = $1 AND resolved_at IS NULL`,
      [flagId, adminId],
    );
    if (!rowCount) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    await this.auth.audit(adminId, 'coins.flag.resolved', ip, {
      type: 'coin_fraud_flag',
      id: flagId,
    });
  }
}
