'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export interface ActionState {
  error?: string;
  done?: string;
}

export async function moderateUser(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get('id') ?? '');
  const op = String(form.get('op') ?? '');
  const res =
    op === 'restore'
      ? await adminFetch(`/v1/admin/users/${id}/restore`, { method: 'POST' })
      : await adminFetch(`/v1/admin/users/${id}/suspend`, {
          method: 'POST',
          body: {
            kind: op === 'ban' ? 'ban' : 'suspension',
            reasonCode: String(form.get('reason') ?? 'other'),
            ...(op === 'ban' ? {} : { days: Number(form.get('days') ?? 1) }),
            ...(form.get('note') ? { note: String(form.get('note')) } : {}),
          },
        });
  if (!res.ok) return { error: res.message };
  revalidatePath(`/users/${id}`);
  return { done: op === 'restore' ? 'Account restored.' : 'Account restricted.' };
}
