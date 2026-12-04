import { type TierLimits, defaultTierLimits } from '@minglo/config';
import type { MembershipTier } from '@minglo/types';
import type { Db } from './social';

/** Lapsed subscriptions whose expiry webhook never arrived are closed after this. */
const MISSED_WEBHOOK_HOURS = 6;

/** Paid tiers whose limits allow incognito, honouring the `limits.tiers` override. */
async function privacyTiers(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = 'limits.tiers'`,
  );
  const override = (rows[0]?.value ?? {}) as Record<string, Partial<TierLimits>>;
  return (Object.keys(defaultTierLimits) as MembershipTier[]).filter((t) => {
    if (t === 'free') return false;
    const patch = override[t];
    return typeof patch?.advancedPrivacy === 'boolean'
      ? patch.advancedPrivacy
      : defaultTierLimits[t].advancedPrivacy;
  });
}

/**
 * Billing housekeeping: closes subscriptions that ran out without an expiry
 * event, revokes their grants, and turns incognito off for people whose
 * membership no longer includes it. Membership checks already stop at a grant's
 * `ends_at`; this keeps the records and privacy settings honest.
 */
export async function sweepBilling(db: Db): Promise<{ expired: number; incognitoOff: number }> {
  const expired = await db.query<{ id: string; user_id: string }>(
    `UPDATE store_subscriptions
        SET status = 'expired', will_renew = false, last_event_at = greatest(last_event_at, now())
      WHERE status IN ('active', 'trial', 'billing_issue', 'paused')
        AND expires_at IS NOT NULL
        AND greatest(expires_at, coalesce(grace_ends_at, expires_at))
            < now() - make_interval(hours => $1)
      RETURNING id, user_id`,
    [MISSED_WEBHOOK_HOURS],
  );
  if (expired.rows.length > 0) {
    await db.query(
      `UPDATE membership_grants SET revoked_at = coalesce(revoked_at, now())
        WHERE subscription_id = ANY($1::uuid[])`,
      [expired.rows.map((r) => r.id)],
    );
  }
  const tiers = await privacyTiers(db);
  const off = await db.query(
    `UPDATE user_preferences pr SET incognito = false
      WHERE pr.incognito
        AND NOT EXISTS (
          SELECT 1 FROM membership_grants g
           WHERE g.user_id = pr.user_id AND g.tier = ANY($1::text[]) AND g.revoked_at IS NULL
             AND g.starts_at <= now() AND (g.ends_at IS NULL OR g.ends_at > now()))`,
    [tiers],
  );
  return { expired: expired.rows.length, incognitoOff: off.rowCount ?? 0 };
}
