export interface Db {
  query<R = unknown>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

/**
 * Fan-out on write: copies a new post into the home feed of the author's
 * followers and friends. Authors with more followers than
 * `social.fanoutMaxFollowers` are marked for read-time merging instead, so one
 * post never writes millions of rows. Visibility is still checked on read.
 */
export async function fanOutPost(
  db: Db,
  postId: string,
): Promise<{ delivered: number; pulled: boolean }> {
  const { rows } = await db.query<{ author_id: string; visibility: string }>(
    'SELECT author_id, visibility FROM posts WHERE id = $1 AND deleted_at IS NULL',
    [postId],
  );
  const post = rows[0];
  if (!post || post.visibility === 'private') return { delivered: 0, pulled: false };
  const setting = await db.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = 'social.fanoutMaxFollowers'`,
  );
  const max = typeof setting.rows[0]?.value === 'number' ? (setting.rows[0].value as number) : 5000;
  const count = await db.query<{ n: string }>(
    'SELECT count(*) AS n FROM user_follows WHERE followee_id = $1',
    [post.author_id],
  );
  if (Number(count.rows[0]?.n ?? 0) > max) {
    await db.query('INSERT INTO feed_pull_authors (author_id) VALUES ($1) ON CONFLICT DO NOTHING', [
      post.author_id,
    ]);
    return { delivered: 0, pulled: true };
  }
  await db.query('DELETE FROM feed_pull_authors WHERE author_id = $1', [post.author_id]);
  const inserted = await db.query(
    `INSERT INTO feed_items (user_id, post_id, author_id)
     SELECT r.user_id, $1, $2 FROM (
       SELECT follower_id AS user_id FROM user_follows WHERE followee_id = $2
       UNION
       SELECT CASE WHEN user_a = $2 THEN user_b ELSE user_a END FROM friendships WHERE user_a = $2 OR user_b = $2
     ) r
     ON CONFLICT DO NOTHING`,
    [postId, post.author_id],
  );
  return { delivered: inserted.rowCount ?? 0, pulled: false };
}

/** Dev auto-approval for a post's media; the post goes live once all of it is approved. */
export async function approvePostMedia(db: Db, mediaId: string): Promise<void> {
  const { rows } = await db.query<{ post_id: string }>(
    `UPDATE post_media SET moderation_status = 'approved', moderation_reason = 'dev auto-approve', moderated_at = now()
      WHERE id = $1 AND moderation_status = 'pending' RETURNING post_id`,
    [mediaId],
  );
  if (!rows[0]) return;
  await db.query(
    `UPDATE posts SET moderation_status = 'approved'
      WHERE id = $1 AND moderation_status = 'pending' AND report_count = 0
        AND NOT EXISTS (SELECT 1 FROM post_media m WHERE m.post_id = $1 AND m.moderation_status <> 'approved')`,
    [rows[0].post_id],
  );
}

/** Feed retention: inbox rows older than 60 days are dropped (older posts stay on profiles). */
export async function trimFeeds(db: Db): Promise<number> {
  const r = await db.query(
    `DELETE FROM feed_items fi USING posts p
      WHERE p.id = fi.post_id AND (p.deleted_at IS NOT NULL OR p.created_at < now() - interval '60 days')`,
  );
  return r.rowCount ?? 0;
}
