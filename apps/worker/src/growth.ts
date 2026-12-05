import { withTransaction } from '@minglo/database';
import type { Pool } from '@minglo/database';

interface Rules {
  referrerPoints: number;
  referredPoints: number;
  qualifyAfterHours: number;
  expireAfterDays: number;
  maxPerDay: number;
  maxPerMonth: number;
  requireVerifiedContact: boolean;
  minProfileCompletion: number;
}

const DEFAULTS: Rules = {
  referrerPoints: 50,
  referredPoints: 20,
  qualifyAfterHours: 24,
  expireAfterDays: 14,
  maxPerDay: 5,
  maxPerMonth: 30,
  requireVerifiedContact: true,
  minProfileCompletion: 60,
};

function readRules(raw: unknown): Rules {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULTS };
  for (const k of Object.keys(out) as (keyof Rules)[]) {
    const v = src[k];
    if (typeof out[k] === 'number' && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      (out as Record<string, unknown>)[k] = Math.floor(v);
    } else if (typeof out[k] === 'boolean' && typeof v === 'boolean') {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

type Outcome = 'rewarded' | 'rejected' | 'waiting';

/**
 * Hourly referral check. A pending referral is paid (non-cash points to both
 * people) once the new account is old enough, active, has a verified email or
 * phone and a mostly complete profile, and shares no device with the inviter.
 * Inviters are capped per day and per month (counted by payout time), and
 * referrals that never qualify expire. Every decision keeps its reason.
 */
export async function qualifyReferrals(
  db: Pool,
): Promise<{ rewarded: number; rejected: number; waiting: number }> {
  const settings = await db.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = 'growth.referral'`,
  );
  const rules = readRules(settings.rows[0]?.value);
  const pending = await db.query<{ id: string }>(
    `SELECT id FROM referrals WHERE status = 'pending'
      AND created_at <= now() - make_interval(hours => $1)
      ORDER BY created_at LIMIT 500`,
    [rules.qualifyAfterHours],
  );
  const counts = { rewarded: 0, rejected: 0, waiting: 0 };
  for (const { id } of pending.rows) {
    const outcome = await decide(db, id, rules);
    counts[outcome] += 1;
  }
  return counts;
}

async function decide(db: Pool, id: string, rules: Rules): Promise<Outcome> {
  return withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{
      referrer_id: string;
      referred_id: string;
      created_at: Date;
      referred_status: string;
      referrer_status: string;
      verified: boolean;
      completion: number | null;
      shared_device: boolean;
    }>(
      `SELECT r.referrer_id, r.referred_id, r.created_at,
              ru.status AS referred_status, iu.status AS referrer_status,
              (ru.email_verified_at IS NOT NULL OR ru.phone_verified_at IS NOT NULL) AS verified,
              p.completion_percent AS completion,
              EXISTS (SELECT 1 FROM user_devices a JOIN user_devices b
                              ON b.installation_hash = a.installation_hash
                       WHERE a.user_id = r.referred_id AND b.user_id = r.referrer_id) AS shared_device
         FROM referrals r
         JOIN users ru ON ru.id = r.referred_id
         JOIN users iu ON iu.id = r.referrer_id
         LEFT JOIN profiles p ON p.user_id = r.referred_id
        WHERE r.id = $1 AND r.status = 'pending'
        FOR UPDATE OF r`,
      [id],
    );
    const r = rows[0];
    if (!r) return 'waiting';
    const reject = async (reason: string): Promise<Outcome> => {
      await tx.query(
        `UPDATE referrals SET status = 'rejected', reject_reason = $2, decided_at = now() WHERE id = $1`,
        [id, reason],
      );
      return 'rejected';
    };
    if (r.shared_device) return reject('same_device');
    if (r.referrer_status !== 'active') return reject('referrer_inactive');
    if (
      r.referred_status === 'suspended' ||
      r.referred_status === 'banned' ||
      r.referred_status === 'deleted'
    ) {
      return reject('account_inactive');
    }
    const ready =
      r.referred_status === 'active' &&
      (!rules.requireVerifiedContact || r.verified) &&
      (r.completion ?? 0) >= rules.minProfileCompletion;
    if (!ready) {
      const expired = r.created_at.getTime() < Date.now() - rules.expireAfterDays * 86_400_000;
      return expired ? reject('not_qualified_in_time') : 'waiting';
    }
    // Caps count referrals already paid to this inviter.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`referrer:${r.referrer_id}`]);
    const paid = await tx.query<{ day: string; month: string }>(
      `SELECT count(*) FILTER (WHERE decided_at > now() - interval '1 day') AS day,
              count(*) FILTER (WHERE decided_at > now() - interval '30 days') AS month
         FROM referrals WHERE referrer_id = $1 AND status = 'rewarded'`,
      [r.referrer_id],
    );
    if (
      Number(paid.rows[0]?.day ?? 0) >= rules.maxPerDay ||
      Number(paid.rows[0]?.month ?? 0) >= rules.maxPerMonth
    ) {
      return reject('referrer_cap');
    }
    await tx.query(
      `UPDATE referrals SET status = 'rewarded', decided_at = now(),
              referrer_points = $2, referred_points = $3 WHERE id = $1`,
      [id, rules.referrerPoints, rules.referredPoints],
    );
    await tx.query(
      `INSERT INTO reward_ledger (user_id, points, reason)
       SELECT * FROM (VALUES ($1::uuid, $3::int, 'referral.inviter'), ($2::uuid, $4::int, 'referral.joined')) v(u, p, reason)
        WHERE v.p > 0`,
      [r.referrer_id, r.referred_id, rules.referrerPoints, rules.referredPoints],
    );
    return 'rewarded';
  });
}

/** Drops onboarding analytics older than the retention setting (default 180 days). */
export async function cleanupAnalytics(db: Pool): Promise<number> {
  const s = await db.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = 'analytics.retentionDays'`,
  );
  const v = s.rows[0]?.value;
  const days = typeof v === 'number' && v >= 7 ? Math.floor(v) : 180;
  const res = await db.query(
    `DELETE FROM analytics_events WHERE received_at < now() - make_interval(days => $1)`,
    [days],
  );
  return res.rowCount ?? 0;
}
