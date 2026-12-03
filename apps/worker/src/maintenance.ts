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
