'use server';

import { redirect } from 'next/navigation';
import { adminFetch, clearSession, setSession } from '@/lib/session';

export interface LoginState {
  step: 'password' | 'mfa' | 'enroll';
  error?: string;
  secret?: string;
  otpauthUrl?: string;
}

export async function signIn(prev: LoginState, form: FormData): Promise<LoginState> {
  if (prev.step === 'password') {
    const res = await adminFetch<{ token: string; stage: 'pending_mfa' | 'enroll_mfa' }>(
      '/v1/admin/auth/login',
      {
        method: 'POST',
        body: {
          email: String(form.get('email') ?? ''),
          password: String(form.get('password') ?? ''),
        },
      },
    );
    if (!res.ok) return { step: 'password', error: res.message };
    await setSession(res.data.token, 600);
    if (res.data.stage === 'pending_mfa') return { step: 'mfa' };
    const setup = await adminFetch<{ secret: string; otpauthUrl: string }>(
      '/v1/admin/auth/mfa/setup',
      { method: 'POST', token: res.data.token },
    );
    if (!setup.ok) return { step: 'password', error: setup.message };
    return { step: 'enroll', ...setup.data };
  }
  const res = await adminFetch<{ token: string }>('/v1/admin/auth/mfa/verify', {
    method: 'POST',
    body: { code: String(form.get('code') ?? '').replace(/\s/g, '') },
  });
  if (!res.ok) {
    if (res.status === 401)
      return { step: 'password', error: 'Your sign-in expired. Start again.' };
    return { ...prev, error: res.message };
  }
  await setSession(res.data.token, 12 * 3600);
  redirect('/');
}

export async function signOut() {
  await adminFetch('/v1/admin/auth/logout', { method: 'POST' });
  await clearSession();
  redirect('/login');
}
