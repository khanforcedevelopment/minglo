'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export async function decideReport(form: FormData) {
  await adminFetch(`/v1/admin/reports/${String(form.get('id') ?? '')}`, {
    method: 'POST',
    body: { status: String(form.get('status') ?? '') },
  });
  revalidatePath('/moderation');
}

export async function decideContent(form: FormData) {
  const kind = String(form.get('kind') ?? '');
  if (!['photos', 'verifications', 'posts'].includes(kind)) return;
  await adminFetch(`/v1/admin/content/${kind}/${String(form.get('id') ?? '')}`, {
    method: 'POST',
    body: { approved: form.get('approved') === 'true' },
  });
  revalidatePath('/moderation');
}

export async function terminateLive(form: FormData) {
  await adminFetch(`/v1/admin/content/live/${String(form.get('id') ?? '')}/terminate`, {
    method: 'POST',
    body: { reason: String(form.get('reason') ?? '') },
  });
  revalidatePath('/moderation');
}
