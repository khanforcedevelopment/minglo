'use client';

import { useActionState } from 'react';
import { type ActionState, moderateUser } from './actions';

const REASONS = [
  'harassment',
  'spam_scam',
  'fake_profile',
  'inappropriate_content',
  'underage',
  'hate',
  'other',
];
const field = 'rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-sm';

export function ModerateForm({
  id,
  restricted,
  canBan,
}: {
  id: string;
  restricted: boolean;
  canBan: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(moderateUser, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={id} />
      {restricted ? (
        <button
          name="op"
          value="restore"
          disabled={pending}
          className="brand-gradient rounded-full px-5 py-2 text-sm font-semibold"
        >
          Restore account
        </button>
      ) : (
        <>
          <select name="reason" className={field} defaultValue="harassment">
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {r.replace('_', ' ')}
              </option>
            ))}
          </select>
          <input
            name="days"
            type="number"
            min={1}
            max={365}
            defaultValue={7}
            className={`${field} w-24`}
            aria-label="Days"
          />
          <input
            name="note"
            placeholder="Internal note"
            maxLength={2000}
            className={`${field} min-w-48 flex-1`}
          />
          <button
            name="op"
            value="suspend"
            disabled={pending}
            className="rounded-full border border-amber-400/60 px-5 py-2 text-sm"
          >
            Suspend
          </button>
          {canBan ? (
            <button
              name="op"
              value="ban"
              disabled={pending}
              className="rounded-full border border-red-400/60 px-5 py-2 text-sm text-red-300"
            >
              Ban
            </button>
          ) : null}
        </>
      )}
      {state.error ? <p className="w-full text-sm text-red-400">{state.error}</p> : null}
      {state.done ? <p className="w-full text-sm text-emerald-400">{state.done}</p> : null}
    </form>
  );
}
