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
