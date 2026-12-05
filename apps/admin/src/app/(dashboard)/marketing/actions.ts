'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export interface AnnState {
  error?: string;
  done?: boolean;
}

export async function publishAnnouncement(_: AnnState, form: FormData): Promise<AnnState> {
  const path = String(form.get('actionPath') ?? '').trim();
  const label = String(form.get('actionLabel') ?? '').trim();
  const res = await adminFetch('/v1/admin/marketing/announcements', {
    method: 'POST',
    body: {
      kind: String(form.get('kind') ?? 'feature'),
      title: String(form.get('title') ?? ''),
      body: String(form.get('body') ?? ''),
      audience: String(form.get('audience') ?? 'all'),
      days: Number(form.get('days') ?? 14),
      ...(path ? { actionPath: path, actionLabel: label } : {}),
    },
  });
  if (!res.ok) return { error: res.message };
  revalidatePath('/marketing');
  return { done: true };
}

export async function stopAnnouncement(form: FormData) {
  await adminFetch(`/v1/admin/marketing/announcements/${String(form.get('id') ?? '')}/stop`, {
    method: 'POST',
  });
  revalidatePath('/marketing');
}
