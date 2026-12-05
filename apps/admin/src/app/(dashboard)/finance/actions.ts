'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export interface AdjustState {
  error?: string;
  balance?: number;
}

export async function adjustCoins(_: AdjustState, form: FormData): Promise<AdjustState> {
  const res = await adminFetch<{ balance: number }>('/v1/admin/finance/adjust', {
    method: 'POST',
    body: {
      userId: String(form.get('userId') ?? '').trim(),
      delta: Number(form.get('delta') ?? 0),
      reason: String(form.get('reason') ?? ''),
    },
  });
  if (!res.ok) return { error: res.message };
  revalidatePath('/finance');
  return { balance: res.data.balance };
}

export async function resolveFlag(form: FormData) {
  await adminFetch(`/v1/admin/finance/flags/${String(form.get('id') ?? '')}/resolve`, {
    method: 'POST',
  });
  revalidatePath('/finance');
}
