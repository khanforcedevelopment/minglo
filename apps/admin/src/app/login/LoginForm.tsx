'use client';

import { useActionState } from 'react';
import { type LoginState, signIn } from './actions';

const input =
  'mt-1 w-full rounded-xl border border-ink-700 bg-ink-900 px-4 py-3 text-sm outline-none focus:border-brand-purple';

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {
    step: 'password',
  });
  return (
    <form action={action} className="mt-6 space-y-4">
      {state.step === 'password' ? (
        <>
          <label className="block text-sm">
            Email
            <input name="email" type="email" autoComplete="username" required className={input} />
          </label>
          <label className="block text-sm">
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className={input}
            />
          </label>
        </>
      ) : (
        <>
          {state.step === 'enroll' ? (
            <div className="rounded-xl border border-ink-700 bg-ink-900 p-4 text-sm text-ink-300">
              <p className="font-semibold text-ink-50">Set up your authenticator app</p>
              <p className="mt-1">
                Add a new account in your authenticator app with this key, then enter the 6-digit
                code it shows. This is required for every admin.
              </p>
              <p className="mt-3 break-all font-mono text-ink-50">{state.secret}</p>
            </div>
          ) : (
            <p className="text-sm text-ink-300">
              Enter the 6-digit code from your authenticator app.
            </p>
          )}
          <label className="block text-sm">
            Code
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              required
              className={input}
            />
          </label>
        </>
      )}
      {state.error ? (
        <p role="alert" className="text-sm text-red-400">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="brand-gradient w-full rounded-full py-3 text-sm font-semibold disabled:opacity-60"
      >
        {pending ? 'Checking…' : state.step === 'password' ? 'Continue' : 'Verify'}
      </button>
    </form>
  );
}
