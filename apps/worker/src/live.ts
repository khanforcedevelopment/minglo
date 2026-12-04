import type { Logger } from '@minglo/observability';
import type { Db } from './social';

/** Redis operations the live jobs need (ioredis satisfies it). */
export interface LiveLink {
  publish(channel: string, message: string): Promise<number>;
  del(...keys: string[]): Promise<number>;
  zcount(key: string, min: number | string, max: number | string): Promise<number>;
}

interface ClosedRow {
  id: string;
  status: 'ended' | 'terminated';
  end_reason: string | null;
}

/** Same keys as apps/api/src/live/sql.ts. */
const liveRoom = (id: string) => `rt:live:${id}`;
const liveMembersKey = (id: string) => `rt:live:members:${id}`;
const liveViewersKey = (id: string) => `live:viewers:${id}`;
const VIEWER_STALE_MS = 75_000;
/** A host whose app has not checked in for this long has lost the stream. */
const HOST_SILENT_SECONDS = 90;
const COMMENT_RETENTION_DAYS = 30;

async function settings(db: Db) {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM app_settings WHERE key IN
       ('live.maxMinutes', 'live.monthlyBudgetMinutes', 'live.alertPercents')`,
  );
  const s = new Map(rows.map((r) => [r.key, r.value]));
  const num = (k: string, d: number) => {
    const v = s.get(k);
    return typeof v === 'number' && v >= 0 ? v : d;
  };
  const pcts = s.get('live.alertPercents');
  return {
    maxMinutes: num('live.maxMinutes', 240) || 240,
    budget: num('live.monthlyBudgetMinutes', 0),
    alertPercents: Array.isArray(pcts)
      ? pcts.filter((p): p is number => typeof p === 'number' && p > 0 && p <= 1000)
      : [50, 80, 100],
  };
}

async function announce(link: LiveLink | undefined, rows: ClosedRow[]) {
  if (!link) return;
  for (const r of rows) {
    await link
      .publish(
        liveRoom(r.id),
        JSON.stringify({
          type: 'live.ended',
          data: { streamId: r.id, status: r.status, endReason: r.end_reason },
        }),
      )
      .catch(() => 0);
    await link.del(liveViewersKey(r.id), liveMembersKey(r.id)).catch(() => 0);
  }
}

async function closeGuestRequests(db: Db, ids: string[]) {
  if (ids.length === 0) return;
  await db.query(
    `UPDATE live_guest_requests SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE 'ended' END,
            decided_at = now()
      WHERE stream_id = ANY($1::uuid[]) AND status IN ('pending', 'accepted')`,
    [ids],
  );
}

/**
 * Runs every minute: ends streams whose host went silent or that passed the
 * maximum length, adds a minute of provider usage for every live stream
 * (host and guests publishing, viewers watching), checks the monthly budget
 * and removes old comments.
 */
export async function sweepLive(
  db: Db,
  deps: { link?: LiveLink; logger: Pick<Logger, 'warn' | 'info'> },
): Promise<{ ended: number; broadcasterMinutes: number; viewerMinutes: number; alerts: number }> {
  const config = await settings(db);
  const closed = await db.query<ClosedRow>(
    `UPDATE live_streams SET status = 'ended', ended_at = now(), viewer_count = 0,
            end_reason = CASE WHEN started_at < now() - make_interval(mins => $1) THEN 'max_duration'
                              ELSE 'host_lost' END
      WHERE status = 'live'
        AND (host_seen_at < now() - make_interval(secs => $2)
             OR started_at < now() - make_interval(mins => $1))
      RETURNING id, status, end_reason`,
    [config.maxMinutes, HOST_SILENT_SECONDS],
  );
  await closeGuestRequests(
    db,
    closed.rows.map((r) => r.id),
  );
  await announce(deps.link, closed.rows);

  const live = await db.query<{ id: string; provider: string; broadcasters: number }>(
    `SELECT s.id, s.provider,
            1 + (SELECT count(*)::int FROM live_participants p WHERE p.stream_id = s.id AND p.role = 'guest')
              AS broadcasters
       FROM live_streams s WHERE s.status = 'live'`,
  );
  const usage = new Map<string, { broadcasters: number; viewers: number }>();
  for (const s of live.rows) {
    const viewers = deps.link
      ? await deps.link
          .zcount(liveViewersKey(s.id), Date.now() - VIEWER_STALE_MS, '+inf')
          .catch(() => 0)
      : 0;
    const u = usage.get(s.provider) ?? { broadcasters: 0, viewers: 0 };
    u.broadcasters += s.broadcasters;
    u.viewers += viewers;
    usage.set(s.provider, u);
  }
  let broadcasterMinutes = 0;
  let viewerMinutes = 0;
  for (const [provider, u] of usage) {
    broadcasterMinutes += u.broadcasters;
    viewerMinutes += u.viewers;
    await db.query(
      `INSERT INTO live_usage_daily (day, provider, streams, broadcaster_minutes, viewer_minutes)
       VALUES (current_date, $1,
               (SELECT count(*)::int FROM live_streams WHERE provider = $1 AND started_at >= current_date),
               $2, $3)
       ON CONFLICT (day, provider) DO UPDATE
         SET streams = EXCLUDED.streams,
             broadcaster_minutes = live_usage_daily.broadcaster_minutes + EXCLUDED.broadcaster_minutes,
             viewer_minutes = live_usage_daily.viewer_minutes + EXCLUDED.viewer_minutes`,
      [provider, u.broadcasters, u.viewers],
    );
  }

  await db.query(
    `DELETE FROM live_comments WHERE id IN (
       SELECT id FROM live_comments WHERE created_at < now() - make_interval(days => $1) LIMIT 5000)`,
    [COMMENT_RETENTION_DAYS],
  );
  const alerts = await checkLiveSpending(db, config, deps.logger);
  return { ended: closed.rowCount ?? 0, broadcasterMinutes, viewerMinutes, alerts };
}

/** Records (once per threshold per month) when live minutes cross a share of the budget. */
export async function checkLiveSpending(
  db: Db,
  config: { budget: number; alertPercents: number[] },
  logger: Pick<Logger, 'warn'>,
): Promise<number> {
  if (config.budget <= 0) return 0;
  const { rows } = await db.query<{ minutes: string }>(
    `SELECT coalesce(sum(broadcaster_minutes + viewer_minutes), 0) AS minutes FROM live_usage_daily
      WHERE day >= date_trunc('month', current_date)`,
  );
  const minutes = Number(rows[0]?.minutes ?? 0);
  let created = 0;
  for (const pct of config.alertPercents) {
    if (minutes * 100 < config.budget * pct) continue;
    const res = await db.query(
      `INSERT INTO live_spending_alerts (month, threshold_pct, minutes, budget_minutes)
       VALUES (date_trunc('month', current_date)::date, $1, $2, $3) ON CONFLICT DO NOTHING`,
      [pct, minutes, config.budget],
    );
    if ((res.rowCount ?? 0) > 0) {
      created += 1;
      await db.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('live', to_char(current_date, 'YYYY-MM'), 'live.spending_alert', $1)`,
        [JSON.stringify({ thresholdPct: pct, minutes, budgetMinutes: config.budget })],
      );
      logger.warn(
        { thresholdPct: pct, minutes, budgetMinutes: config.budget },
        'live provider usage passed a spending alert threshold',
      );
    }
  }
  return created;
}

/**
 * Emergency termination by a moderator: ends the stream at once for
 * everyone, records who did it and why, and queues a `live.terminated` event.
 * Used by `pnpm --filter @minglo/worker live:terminate` now and by the admin
 * dashboard later (Phase 13).
 */
export async function terminateLiveStream(
  db: Db,
  link: LiveLink | undefined,
  input: { streamId: string; adminId: string | null; reason: string },
): Promise<boolean> {
  const { rows } = await db.query<ClosedRow & { host_id: string }>(
    `WITH closed AS (
       UPDATE live_streams SET status = 'terminated', ended_at = now(), end_reason = 'moderator',
              terminated_by = $2, viewer_count = 0
        WHERE id = $1 AND status = 'live'
        RETURNING id, status, end_reason, host_id),
     logged AS (
       INSERT INTO live_moderation_actions (stream_id, admin_id, actor_role, action, target_user_id, reason)
       SELECT id, $2, 'moderator', 'terminate', host_id, $3 FROM closed),
     queued AS (
       INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       SELECT 'live', id::text, 'live.terminated',
              jsonb_build_object('streamId', id, 'hostId', host_id, 'reason', $3::text) FROM closed)
     SELECT * FROM closed`,
    [input.streamId, input.adminId, input.reason.slice(0, 500)],
  );
  if (rows.length === 0) return false;
  await closeGuestRequests(db, [input.streamId]);
  await announce(link, rows);
  return true;
}
