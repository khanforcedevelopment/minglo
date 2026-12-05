import type { Logger } from '@minglo/observability';
import { type PushProvider, type RealtimeLink, sendToUser, userChannel } from './messaging';
import type { Db } from './social';

interface CallRow {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string;
  kind: 'audio' | 'video';
  status: string;
  provider: string;
  created_at: Date;
  answered_at: Date | null;
  ended_at: Date | null;
  duration_seconds: number;
  end_reason: string | null;
}

const COLUMNS = `id, conversation_id, caller_id, callee_id, kind, status, provider, created_at,
  answered_at, ended_at, duration_seconds, end_reason`;

async function settings(db: Db) {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM app_settings WHERE key IN
       ('calls.ringSeconds', 'calls.maxMinutes', 'calls.monthlyBudgetMinutes', 'calls.alertPercents')`,
  );
  const s = new Map(rows.map((r) => [r.key, r.value]));
  const num = (k: string, d: number) => {
    const v = s.get(k);
    return typeof v === 'number' && v >= 0 ? v : d;
  };
  const pcts = s.get('calls.alertPercents');
  return {
    ringSeconds: num('calls.ringSeconds', 45) || 45,
    maxMinutes: num('calls.maxMinutes', 120) || 120,
    budget: num('calls.monthlyBudgetMinutes', 0),
    alertPercents: Array.isArray(pcts)
      ? pcts.filter((p): p is number => typeof p === 'number' && p > 0 && p <= 1000)
      : [50, 80, 100],
  };
}

/** Same shape as the API's per-viewer call view. */
function frame(row: CallRow, viewer: string, ringSeconds: number): string {
  const outgoing = row.caller_id === viewer;
  return JSON.stringify({
    type: 'call.updated',
    data: {
      id: row.id,
      conversationId: row.conversation_id,
      kind: row.kind,
      status: row.status,
      direction: outgoing ? 'outgoing' : 'incoming',
      peerId: outgoing ? row.callee_id : row.caller_id,
      createdAt: row.created_at.toISOString(),
      answeredAt: row.answered_at?.toISOString() ?? null,
      endedAt: row.ended_at?.toISOString() ?? null,
      durationSeconds: row.duration_seconds,
      endReason: row.end_reason,
      ringSeconds,
    },
  });
}

async function publish(realtime: RealtimeLink | undefined, row: CallRow, ringSeconds: number) {
  if (!realtime) return;
  for (const user of [row.caller_id, row.callee_id]) {
    await realtime.publish(userChannel(user), frame(row, user, ringSeconds)).catch(() => 0);
  }
}

async function callerName(db: Db, userId: string): Promise<string> {
  const { rows } = await db.query<{ display_name: string | null }>(
    'SELECT display_name FROM profiles WHERE user_id = $1',
    [userId],
  );
  return rows[0]?.display_name ?? 'Minglo';
}

/**
 * Wakes the callee's devices for an incoming call. Sent even when they have a
 * socket open, because a backgrounded app may not show the ringing screen.
 */
export async function pushIncomingCall(
  db: Db,
  push: PushProvider,
  event: { callId: string; callerId: string; calleeId: string; kind: 'audio' | 'video' },
): Promise<{ sent: number; skipped?: string }> {
  const { rows } = await db.query<{ status: string }>('SELECT status FROM calls WHERE id = $1', [
    event.callId,
  ]);
  if (rows[0]?.status !== 'ringing') return { sent: 0, skipped: 'not_ringing' };
  const sent = await sendToUser(
    db,
    push,
    event.calleeId,
    {
      title: await callerName(db, event.callerId),
      body: event.kind === 'video' ? 'Incoming video call' : 'Incoming voice call',
      data: { type: 'call', callId: event.callId },
    },
    'calls',
  );
  return { sent };
}

async function addUsage(db: Db, row: CallRow) {
  const minutes = row.answered_at ? Math.ceil(row.duration_seconds / 60) * 2 : 0;
  await db.query(
    `INSERT INTO call_usage_daily (day, provider, kind, calls, participant_minutes, failures)
     VALUES (current_date, $1, $2, 1, $3, 0)
     ON CONFLICT (day, provider, kind) DO UPDATE
       SET calls = call_usage_daily.calls + 1,
           participant_minutes = call_usage_daily.participant_minutes + EXCLUDED.participant_minutes`,
    [row.provider, row.kind, minutes],
  );
}

/**
 * Runs every minute: unanswered calls become missed (with a push to the
 * callee), calls past the maximum length are ended, and provider usage is
 * checked against the monthly budget.
 */
export async function sweepCalls(
  db: Db,
  deps: { push?: PushProvider; realtime?: RealtimeLink; logger: Pick<Logger, 'warn' | 'info'> },
): Promise<{ missed: number; ended: number; alerts: number }> {
  const config = await settings(db);
  const missed = await db.query<CallRow>(
    `UPDATE calls SET status = 'missed', ended_at = now(), end_reason = 'timeout'
      WHERE status = 'ringing' AND created_at < now() - make_interval(secs => $1)
      RETURNING ${COLUMNS}`,
    [config.ringSeconds],
  );
  for (const row of missed.rows) {
    await publish(deps.realtime, row, config.ringSeconds);
    if (deps.push) {
      await sendToUser(
        db,
        deps.push,
        row.callee_id,
        {
          title: await callerName(db, row.caller_id),
          body: row.kind === 'video' ? 'Missed video call' : 'Missed voice call',
          data: { type: 'missed_call', callId: row.id },
        },
        'calls',
      ).catch(() => 0);
    }
  }
  // A call nobody hung up (app killed, network gone) is closed at the limit and
  // counted as exactly the limit; the provider stops billing once both devices drop.
  const ended = await db.query<CallRow>(
    `UPDATE calls SET status = 'ended', ended_at = now(), end_reason = 'max_duration',
            duration_seconds = least($1 * 60, greatest(0, floor(extract(epoch FROM now() - answered_at))))::int
      WHERE status = 'accepted' AND answered_at < now() - make_interval(mins => $1)
      RETURNING ${COLUMNS}`,
    [config.maxMinutes],
  );
  for (const row of ended.rows) {
    await addUsage(db, row);
    await publish(deps.realtime, row, config.ringSeconds);
  }
  const alerts = await checkSpending(db, config, deps.logger);
  return { missed: missed.rowCount ?? 0, ended: ended.rowCount ?? 0, alerts };
}

/** Records (once per threshold per month) when provider minutes cross a share of the budget. */
export async function checkSpending(
  db: Db,
  config: { budget: number; alertPercents: number[] },
  logger: Pick<Logger, 'warn'>,
): Promise<number> {
  if (config.budget <= 0) return 0;
  const { rows } = await db.query<{ minutes: string }>(
    `SELECT coalesce(sum(participant_minutes), 0) AS minutes FROM call_usage_daily
      WHERE day >= date_trunc('month', current_date)`,
  );
  const minutes = Number(rows[0]?.minutes ?? 0);
  let created = 0;
  for (const pct of config.alertPercents) {
    if (minutes * 100 < config.budget * pct) continue;
    const res = await db.query(
      `INSERT INTO call_spending_alerts (month, threshold_pct, minutes, budget_minutes)
       VALUES (date_trunc('month', current_date)::date, $1, $2, $3) ON CONFLICT DO NOTHING`,
      [pct, minutes, config.budget],
    );
    if ((res.rowCount ?? 0) > 0) {
      created += 1;
      await db.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('calls', to_char(current_date, 'YYYY-MM'), 'calls.spending_alert', $1)`,
        [JSON.stringify({ thresholdPct: pct, minutes, budgetMinutes: config.budget })],
      );
      logger.warn(
        { thresholdPct: pct, minutes, budgetMinutes: config.budget },
        'call provider usage passed a spending alert threshold',
      );
    }
  }
  return created;
}
