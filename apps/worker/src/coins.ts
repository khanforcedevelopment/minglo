import { randomUUID } from 'node:crypto';
import { type Pool, withTransaction } from '@minglo/database';
import { type PushProvider, sendToUser } from './messaging';
import type { Db } from './social';

/** New accounts gifting one person from many directions look like coin farming. */
const FARMING_SENDERS = 5;
const NEW_ACCOUNT_DAYS = 7;

/**
 * Hourly coin checks. Flags (never fixes) wallets whose balance differs from
 * the sum of their ledger, and recipients who get gifts from many brand-new
 * accounts in a day. Flags wait for a finance or trust & safety review.
 */
export async function reconcileCoins(db: Db): Promise<{ mismatches: number; farming: number }> {
  const mismatches = await db.query<{ user_id: string; balance: string; total: string }>(
    `SELECT w.user_id, w.balance, coalesce(l.total, 0) AS total
       FROM coin_wallets w
       LEFT JOIN (SELECT user_id, sum(delta) AS total FROM coin_ledger GROUP BY user_id) l
              ON l.user_id = w.user_id
      WHERE w.balance <> coalesce(l.total, 0)`,
  );
  for (const m of mismatches.rows) {
    await flag(db, m.user_id, 'ledger_mismatch', { balance: m.balance, ledger: m.total });
  }
  const farming = await db.query<{ recipient_id: string; senders: string }>(
    `SELECT t.recipient_id, count(DISTINCT t.sender_id) AS senders
       FROM gift_transactions t JOIN users u ON u.id = t.sender_id
      WHERE t.created_at > now() - interval '1 day'
        AND u.created_at > now() - make_interval(days => $1)
      GROUP BY t.recipient_id
     HAVING count(DISTINCT t.sender_id) >= $2`,
    [NEW_ACCOUNT_DAYS, FARMING_SENDERS],
  );
  for (const f of farming.rows) {
    await flag(db, f.recipient_id, 'gift_farming', { newAccountSenders: Number(f.senders) });
  }
  return { mismatches: mismatches.rows.length, farming: farming.rows.length };
}

async function flag(db: Db, userId: string, kind: string, details: Record<string, unknown>) {
  await db.query(
    `INSERT INTO coin_fraud_flags (user_id, kind, details) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, kind) WHERE resolved_at IS NULL DO NOTHING`,
    [userId, kind, JSON.stringify(details)],
  );
}

/**
 * An audited administrator adjustment: only an active Super Admin or Finance
 * Manager, always with a reason, written to the ledger, the adjustments table
 * and the admin audit log in one transaction. Never takes a balance below zero.
 */
export async function adjustCoins(
  pool: Pool,
  input: { userId: string; delta: number; adminId: string; reason: string },
): Promise<{ ledgerId: string; balance: number }> {
  if (!Number.isSafeInteger(input.delta) || input.delta === 0) {
    throw new Error('delta must be a non-zero whole number');
  }
  if (Math.abs(input.delta) > 1_000_000) throw new Error('delta is too large');
  if (input.reason.trim().length < 5)
    throw new Error('a reason of at least 5 characters is required');
  return withTransaction(pool, async (q) => {
    const admin = await q.query<{ ok: boolean }>(
      `SELECT (a.status = 'active' AND r.key IN ('super_admin', 'finance')) AS ok
         FROM admin_users a JOIN admin_roles r ON r.id = a.role_id WHERE a.id = $1`,
      [input.adminId],
    );
    if (!admin.rows[0]?.ok)
      throw new Error('admin not found, disabled or not allowed to adjust coins');
    const res = await q.query<{ ledger_id: string; balance: string }>(
      `SELECT * FROM apply_coin_delta($1, $2, 'admin_adjustment', 'admin', $3, $4, $5)`,
      [input.userId, input.delta, input.adminId, `admin:${randomUUID()}`, input.reason.trim()],
    );
    const row = res.rows[0]!;
    await q.query(
      `INSERT INTO coin_admin_adjustments (user_id, admin_id, delta, reason, ledger_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [input.userId, input.adminId, input.delta, input.reason.trim(), row.ledger_id],
    );
    await q.query(
      `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, metadata)
       VALUES ($1, 'coins.adjust', 'user', $2, $3)`,
      [
        input.adminId,
        input.userId,
        JSON.stringify({
          delta: input.delta,
          reason: input.reason.trim(),
          ledgerId: row.ledger_id,
        }),
      ],
    );
    return { ledgerId: String(row.ledger_id), balance: Number(row.balance) };
  });
}

/** Tells the recipient about a gift (no coin amounts in the notification). */
export async function pushGift(
  db: Db,
  push: PushProvider,
  event: { giftTransactionId: string; senderId: string; recipientId: string; giftId: string },
): Promise<number> {
  const { rows } = await db.query<{ sender: string | null; gift: string | null }>(
    `SELECT (SELECT display_name FROM profiles WHERE user_id = $1) AS sender,
            (SELECT name FROM gift_catalog WHERE id = $2) AS gift`,
    [event.senderId, event.giftId],
  );
  return sendToUser(
    db,
    push,
    event.recipientId,
    {
      title: rows[0]?.sender ?? 'Minglo',
      body: `Sent you a ${rows[0]?.gift ?? 'gift'}`,
      data: { type: 'gift', giftTransactionId: event.giftTransactionId },
    },
    'gifts',
  );
}
