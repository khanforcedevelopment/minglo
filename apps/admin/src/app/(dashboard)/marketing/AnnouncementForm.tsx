'use client';

import { useActionState } from 'react';
import { type AnnState, publishAnnouncement } from './actions';

const field = 'rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-sm';

export function AnnouncementForm() {
  const [state, action, pending] = useActionState<AnnState, FormData>(publishAnnouncement, {});
  return (
    <form action={action} className="grid gap-3 md:grid-cols-2">
      <input name="title" required maxLength={80} placeholder="Title" className={field} />
      <div className="flex gap-3">
        <select name="kind" className={field} defaultValue="feature">
          <option value="feature">Feature</option>
          <option value="campaign">Campaign</option>
        </select>
        <select name="audience" className={field} defaultValue="all">
          <option value="all">Everyone</option>
          <option value="free">Free members</option>
          <option value="paid">Paid members</option>
          <option value="new">New members</option>
        </select>
        <input
          name="days"
          type="number"
          min={1}
          max={365}
          defaultValue={14}
          className={`${field} w-24`}
          aria-label="Days"
        />
      </div>
      <textarea
        name="body"
        required
        maxLength={400}
        placeholder="Message (shown as written)"
        className={`${field} md:col-span-2`}
      />
      <input
        name="actionPath"
        placeholder="In-app screen, e.g. /wallet (optional)"
        pattern="^/[a-z0-9/_-]{1,80}$"
        className={field}
      />
      <input
        name="actionLabel"
        maxLength={30}
        placeholder="Button text (with a screen)"
        className={field}
      />
      <div className="md:col-span-2">
        <button
          disabled={pending}
          className="brand-gradient rounded-full px-5 py-2 text-sm font-semibold"
        >
          Publish
        </button>
        {state.error ? <span className="ml-3 text-sm text-red-400">{state.error}</span> : null}
        {state.done ? <span className="ml-3 text-sm text-emerald-400">Published.</span> : null}
      </div>
    </form>
  );
}
