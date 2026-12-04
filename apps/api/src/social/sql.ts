/**
 * Who may see a post. `v` is the viewer parameter (e.g. `$1`); the query must
 * alias posts as `p`, the author's users row as `au`, profiles as `ap` and
 * user_preferences as `apr`. Authors always see their own posts.
 */
export const VISIBLE_POST = (v: string) => `
  p.deleted_at IS NULL
  AND (p.author_id = ${v} OR (
        p.moderation_status = 'approved'
    AND au.status = 'active' AND au.deleted_at IS NULL AND NOT ap.is_paused
    AND NOT EXISTS (SELECT 1 FROM user_blocks b
                     WHERE (b.blocker_id = ${v} AND b.blocked_id = p.author_id)
                        OR (b.blocker_id = p.author_id AND b.blocked_id = ${v}))
    AND (NOT apr.incognito OR incognito_allows(p.author_id, ${v}))
    AND (p.visibility = 'public'
         OR (p.visibility IN ('followers', 'friends') AND EXISTS (
               SELECT 1 FROM friendships fr
                WHERE fr.user_a = LEAST(p.author_id, ${v}) AND fr.user_b = GREATEST(p.author_id, ${v})))
         OR (p.visibility = 'followers' AND EXISTS (
               SELECT 1 FROM user_follows f WHERE f.follower_id = ${v} AND f.followee_id = p.author_id)))
  ))`;

export const POST_JOINS = `
  JOIN users au ON au.id = p.author_id
  JOIN profiles ap ON ap.user_id = p.author_id
  JOIN user_preferences apr ON apr.user_id = p.author_id`;

/** Keyset cursor on the time-ordered post id. */
export const encodeIdCursor = (id: string) => Buffer.from(id).toString('base64url');

export function decodeIdCursor(raw: string | undefined): string | null {
  if (!raw) return null;
  const id = Buffer.from(raw, 'base64url').toString('utf8');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ? id : 'invalid';
}
