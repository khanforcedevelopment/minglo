'use server';

import { adminFetch } from '@/lib/session';

export interface PasswordState {
  error?: string;
  done?: boolean;
}

export async function changePassword(_: PasswordState, form: FormData): Promise<PasswordState> {
  const next = String(form.get('newPassword') ?? '');
  if (next !== String(form.get('confirm') ?? ''))
    return { error: 'The new passwords do not match.' };
  const res = await adminFetch('/v1/admin/auth/password', {
    method: 'POST',
    body: { currentPassword: String(form.get('currentPassword') ?? ''), newPassword: next },
  });
  return res.ok ? { done: true } : { error: res.message };
}
