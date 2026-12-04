import { type Pool, withTransaction } from '@minglo/database';

/**
 * Hard-deletes accounts whose deletion grace period has ended. Cascades remove
 * profile, preferences, sessions, devices, MFA, consent and identities; the
 * request row is kept (user_id nulled) as proof the deletion happened.
 */
export async function processDueDeletions(pool: Pool, batchSize = 25): Promise<number> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM account_deletion_requests
        WHERE status = 'scheduled' AND scheduled_for <= now() AND user_id IS NOT NULL
        ORDER BY scheduled_for LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );
    for (const row of rows) {
      await tx.query(
        `UPDATE account_deletion_requests SET status = 'completed', completed_at = now() WHERE id = $1`,
        [row.id],
      );
      // Queue every stored file of this user for removal before the rows disappear.
      await tx.query(
        `INSERT INTO storage_deletions (object_key)
         SELECT k FROM (
           SELECT object_key AS k FROM profile_photos WHERE user_id = $1
           UNION ALL SELECT thumb_key FROM profile_photos WHERE user_id = $1
           UNION ALL SELECT object_key FROM profile_videos WHERE user_id = $1
           UNION ALL SELECT evidence_key FROM verification_requests WHERE user_id = $1 AND evidence_key IS NOT NULL
           UNION ALL SELECT object_key FROM media_uploads WHERE user_id = $1 AND status = 'pending'
         ) keys`,
        [row.user_id],
      );
      await tx.query('DELETE FROM users WHERE id = $1', [row.user_id]);
    }
    return rows.length;
  });
}

/** Removes expired auth artefacts so these tables stay small. */
export async function cleanupAuthArtifacts(
  pool: Pool,
): Promise<{ otps: number; refreshTokens: number }> {
  const otps = await pool.query(
    `DELETE FROM otp_challenges WHERE expires_at < now() - interval '1 day'`,
  );
  const refreshTokens = await pool.query(
    `DELETE FROM auth_refresh_tokens
      WHERE (used_at IS NOT NULL AND used_at < now() - interval '30 days')
         OR expires_at < now() - interval '1 day'`,
  );
  return { otps: otps.rowCount ?? 0, refreshTokens: refreshTokens.rowCount ?? 0 };
}

/** Drops old daily swipe counters and long-finished boosts (Minglo Match). */
export async function cleanupMatchArtifacts(
  pool: Pool,
): Promise<{ quotas: number; boosts: number }> {
  const quotas = await pool.query(
    `DELETE FROM swipe_quotas WHERE day < (now() AT TIME ZONE 'UTC')::date - 7`,
  );
  const boosts = await pool.query(
    `DELETE FROM profile_boosts WHERE ends_at < now() - interval '400 days'`,
  );
  return { quotas: quotas.rowCount ?? 0, boosts: boosts.rowCount ?? 0 };
}

/**
 * Minglo Discover retention: daily counters after 7 days, profile visits after
 * 180 days, and answered or cancelled requests after 90 days (declines are kept
 * that long so the re-request cool-down still works).
 */
export async function cleanupDiscoverArtifacts(
  pool: Pool,
): Promise<{ quotas: number; visits: number; requests: number }> {
  const quotas = await pool.query(
    `DELETE FROM discover_quotas WHERE day < (now() AT TIME ZONE 'UTC')::date - 7`,
  );
  const visits = await pool.query(
    `DELETE FROM profile_visits WHERE last_visited_at < now() - interval '180 days'`,
  );
  let requests = 0;
  for (const table of ['friend_requests', 'message_requests']) {
    const r = await pool.query(
      `DELETE FROM ${table}
        WHERE status IN ('declined', 'cancelled') AND responded_at < now() - interval '90 days'`,
    );
    requests += r.rowCount ?? 0;
  }
  return { quotas: quotas.rowCount ?? 0, visits: visits.rowCount ?? 0, requests };
}

/** Days after a verification decision that the selfie evidence is kept. */
export const VERIFICATION_EVIDENCE_RETENTION_DAYS = 30;

/**
 * Expires unused upload tickets and old verification selfies, queueing their
 * files for deletion in the same transaction.
 */
export async function cleanupMedia(pool: Pool): Promise<{ uploads: number; evidence: number }> {
  return withTransaction(pool, async (tx) => {
    const uploads = await tx.query(
      `WITH expired AS (
         UPDATE media_uploads SET status = 'expired'
          WHERE status = 'pending' AND expires_at < now() - interval '10 minutes'
          RETURNING object_key)
       INSERT INTO storage_deletions (object_key) SELECT object_key FROM expired`,
    );
    const evidence = await tx.query(
      `WITH old AS (
         UPDATE verification_requests v SET evidence_deleted_at = now(), evidence_key = NULL
           FROM verification_requests o
          WHERE v.id = o.id AND v.evidence_key IS NOT NULL AND v.decided_at IS NOT NULL
            AND v.decided_at < now() - make_interval(days => $1)
          RETURNING o.evidence_key)
       INSERT INTO storage_deletions (object_key) SELECT evidence_key FROM old`,
      [VERIFICATION_EVIDENCE_RETENTION_DAYS],
    );
    return { uploads: uploads.rowCount ?? 0, evidence: evidence.rowCount ?? 0 };
  });
}

/** Removes queued files from storage; rows are deleted only after the files are gone. */
export async function drainStorageDeletions(
  pool: Pool,
  storage: { delete(keys: string[]): Promise<void> },
  batchSize = 200,
): Promise<number> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string; object_key: string }>(
      `SELECT id, object_key FROM storage_deletions WHERE attempts < 10
        ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id);
    try {
      await storage.delete(rows.map((r) => r.object_key));
    } catch {
      await tx.query(
        'UPDATE storage_deletions SET attempts = attempts + 1 WHERE id = ANY($1::bigint[])',
        [ids],
      );
      return 0;
    }
    await tx.query('DELETE FROM storage_deletions WHERE id = ANY($1::bigint[])', [ids]);
    return rows.length;
  });
}
