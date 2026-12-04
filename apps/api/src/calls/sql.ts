import type { Call, CallKind, CallStatus } from '@minglo/types';
import type { Queryable } from '../auth/db';
import { userChannel } from '../messaging/sql';

export interface CallRow {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string;
  kind: CallKind;
  status: CallStatus;
  provider: string;
  channel: string;
  caller_uid: number;
  callee_uid: number;
  created_at: Date;
  answered_at: Date | null;
  ended_at: Date | null;
  duration_seconds: number;
  end_reason: string | null;
}

export const CALL_COLUMNS = `c.id, c.conversation_id, c.caller_id, c.callee_id, c.kind, c.status,
  c.provider, c.channel, c.caller_uid, c.callee_uid, c.created_at, c.answered_at, c.ended_at,
  c.duration_seconds, c.end_reason`;

export const OPEN_STATUSES = `('ringing', 'accepted')`;

/** The call as `viewer` sees it. Contains no RTC secrets. */
export function toCall(row: CallRow, viewer: string, ringSeconds: number): Call {
  const outgoing = row.caller_id === viewer;
  return {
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
  };
}

/**
 * Closes a call: ringing calls become cancelled (or declined, when the callee
 * hangs up), live calls become ended with their duration. Returns null when
 * the call was already closed.
 */
export async function closeCallIn(
  tx: Queryable,
  id: string,
  status: Exclude<CallStatus, 'ringing' | 'accepted'>,
  reason: string,
): Promise<CallRow | null> {
  const { rows } = await tx.query<CallRow>(
    `UPDATE calls c SET status = $2, ended_at = now(), end_reason = $3,
            duration_seconds = CASE WHEN c.answered_at IS NULL THEN 0
                                    ELSE greatest(0, floor(extract(epoch FROM now() - c.answered_at)))::int END
      WHERE c.id = $1 AND c.status IN ${OPEN_STATUSES}
      RETURNING ${CALL_COLUMNS}`,
    [id, status, reason],
  );
  const row = rows[0] ?? null;
  if (row && row.answered_at) await recordUsageIn(tx, row, reason);
  return row;
}

/** Adds a finished call to the daily provider usage (participant-minutes). */
export async function recordUsageIn(tx: Queryable, row: CallRow, reason: string): Promise<void> {
  const minutes = row.answered_at ? Math.ceil(row.duration_seconds / 60) * 2 : 0;
  const failed = reason === 'network' || reason === 'error' ? 1 : 0;
  await tx.query(
    `INSERT INTO call_usage_daily (day, provider, kind, calls, participant_minutes, failures)
     VALUES (current_date, $1, $2, 1, $3, $4)
     ON CONFLICT (day, provider, kind) DO UPDATE
       SET calls = call_usage_daily.calls + 1,
           participant_minutes = call_usage_daily.participant_minutes + EXCLUDED.participant_minutes,
           failures = call_usage_daily.failures + EXCLUDED.failures`,
    [row.provider, row.kind, minutes, failed],
  );
}

/** Ends any ringing or live call between two people (used when one blocks the other). */
export async function endCallsBetweenIn(
  tx: Queryable,
  a: string,
  b: string,
  reason: string,
): Promise<CallRow[]> {
  const { rows } = await tx.query<{ id: string; status: CallStatus }>(
    `SELECT id, status FROM calls
      WHERE status IN ${OPEN_STATUSES}
        AND ((caller_id = $1 AND callee_id = $2) OR (caller_id = $2 AND callee_id = $1))
      FOR UPDATE`,
    [a, b],
  );
  const closed: CallRow[] = [];
  for (const r of rows) {
    const row = await closeCallIn(tx, r.id, r.status === 'ringing' ? 'cancelled' : 'ended', reason);
    if (row) closed.push(row);
  }
  return closed;
}

/** Realtime frames telling both participants a call changed. */
export function callFrames(
  row: CallRow,
  ringSeconds: number,
  type: 'call.updated' | 'call.incoming' = 'call.updated',
) {
  return [row.caller_id, row.callee_id].map((user) => ({
    channel: userChannel(user),
    frame: JSON.stringify({
      type: type === 'call.incoming' && user === row.caller_id ? 'call.updated' : type,
      data: toCall(row, user, ringSeconds),
    }),
  }));
}
