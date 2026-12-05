'use client';

import { useActionState } from 'react';
import { type AdjustState, adjustCoins } from './actions';

const field = 'rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-sm';

export function AdjustForm() {
  const [state, action, pending] = useActionState<AdjustState, FormData>(adjustCoins, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input
        name="userId"
        required
        placeholder="Member id"
        className={`${field} min-w-72 flex-1`}
      />
      <input
        name="delta"
        type="number"
        required
        placeholder="+/- coins"
        className={`${field} w-32`}
      />
      <input
        name="reason"
        required
        minLength={5}
        maxLength={500}
        placeholder="Reason (kept forever)"
        className={`${field} min-w-64 flex-1`}
      />
      <button
        disabled={pending}
        className="brand-gradient rounded-full px-5 py-2 text-sm font-semibold"
      >
        Adjust
      </button>
      {state.error ? <p className="w-full text-sm text-red-400">{state.error}</p> : null}
      {state.balance !== undefined ? (
        <p className="w-full text-sm text-emerald-400">
          Done. New balance: {state.balance.toLocaleString('en')} coins.
        </p>
      ) : null}
    </form>
  );
}
