'use client';

import { useActionState } from 'react';
import { type CreateState, createAdmin } from './actions';

const ROLES = [
  'super_admin',
  'administrator',
  'moderator',
  'support',
  'finance',
  'marketing',
  'analyst',
];
const field = 'rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-sm';

export function CreateAdminForm() {
  const [state, action, pending] = useActionState<CreateState, FormData>(createAdmin, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input
        name="email"
        type="email"
        required
        placeholder="Email"
        className={`${field} min-w-56 flex-1`}
      />
      <input name="displayName" required minLength={2} placeholder="Name" className={field} />
      <select name="role" defaultValue="support" className={field}>
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {r.replace('_', ' ')}
          </option>
        ))}
      </select>
      <button
        disabled={pending}
        className="brand-gradient rounded-full px-5 py-2 text-sm font-semibold"
      >
        Create admin
      </button>
      {state.error ? <p className="w-full text-sm text-red-400">{state.error}</p> : null}
      {state.created ? (
        <p className="w-full rounded-xl border border-emerald-400/40 bg-emerald-400/10 p-3 text-sm">
          Created {state.created.email}. One-time password (shown once, send it privately):{' '}
          <code className="font-mono">{state.created.oneTimePassword}</code>
        </p>
      ) : null}
    </form>
  );
}
