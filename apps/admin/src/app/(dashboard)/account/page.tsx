'use client';

import { useActionState } from 'react';
import { Card, PageHeader } from '@/components/ui';
import { type PasswordState, changePassword } from './actions';

const field = 'mt-1 w-full rounded-xl border border-ink-700 bg-ink-900 px-4 py-2.5 text-sm';

export default function AccountPage() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePassword, {});
  return (
    <>
      <PageHeader
        title="Your account"
        description="Change your password. Your other sessions are signed out."
      />
      <Card className="max-w-md">
        <form action={action} className="space-y-4">
          <label className="block text-sm">
            Current password
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              className={field}
            />
          </label>
          <label className="block text-sm">
            New password (12 characters or more)
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              className={field}
            />
          </label>
          <label className="block text-sm">
            Repeat new password
            <input
              name="confirm"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              className={field}
            />
          </label>
          {state.error ? <p className="text-sm text-red-400">{state.error}</p> : null}
          {state.done ? <p className="text-sm text-emerald-400">Password changed.</p> : null}
          <button
            disabled={pending}
            className="brand-gradient rounded-full px-5 py-2.5 text-sm font-semibold"
          >
            Change password
          </button>
        </form>
      </Card>
    </>
  );
}
