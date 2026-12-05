'use client';

import { useActionState } from 'react';
import { type ExpState, createExperiment } from './actions';

const field = 'rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-sm';

export function ExperimentForm() {
  const [state, action, pending] = useActionState<ExpState, FormData>(createExperiment, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input name="key" required placeholder="key, e.g. feed.layout" className={field} />
      <input
        name="description"
        required
        minLength={3}
        placeholder="What changes"
        className={`${field} min-w-64 flex-1`}
      />
      <input
        name="variants"
        required
        defaultValue="control:50, b:50"
        className={field}
        aria-label="Variants and weights"
      />
      <input
        name="traffic"
        type="number"
        min={0}
        max={100}
        defaultValue={100}
        className={`${field} w-24`}
        aria-label="Traffic %"
      />
      <button
        disabled={pending}
        className="brand-gradient rounded-full px-5 py-2 text-sm font-semibold"
      >
        Create draft
      </button>
      {state.error ? <p className="w-full text-sm text-red-400">{state.error}</p> : null}
      {state.done ? (
        <p className="w-full text-sm text-emerald-400">Draft created. Start it when ready.</p>
      ) : null}
    </form>
  );
}
