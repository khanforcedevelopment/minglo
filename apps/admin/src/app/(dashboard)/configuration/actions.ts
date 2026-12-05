'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export async function toggleFlag(form: FormData) {
  const key = String(form.get('key') ?? '');
  await adminFetch(`/v1/admin/config/flags/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    body: { enabled: form.get('enabled') === 'true' },
  });
  revalidatePath('/configuration');
}
