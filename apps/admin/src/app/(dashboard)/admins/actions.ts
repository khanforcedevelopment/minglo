'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export interface CreateState {
  error?: string;
  created?: { email: string; oneTimePassword: string };
}

export async function createAdmin(_: CreateState, form: FormData): Promise<CreateState> {
  const email = String(form.get('email') ?? '');
  const res = await adminFetch<{ id: string; oneTimePassword: string }>('/v1/admin/admins', {
    method: 'POST',
    body: {
      email,
      displayName: String(form.get('displayName') ?? ''),
      role: String(form.get('role') ?? ''),
    },
  });
  if (!res.ok) return { error: res.message };
  revalidatePath('/admins');
  return { created: { email, oneTimePassword: res.data.oneTimePassword } };
}

export async function adminAction(form: FormData) {
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  if (!['disable', 'enable', 'reset-mfa'].includes(op)) return;
  await adminFetch(`/v1/admin/admins/${id}/${op}`, { method: 'POST' });
  revalidatePath('/admins');
}
