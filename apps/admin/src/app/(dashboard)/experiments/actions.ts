'use server';

import { revalidatePath } from 'next/cache';
import { adminFetch } from '@/lib/session';

export interface ExpState {
  error?: string;
  done?: boolean;
}

/** Variants are typed as "control:50, big:50". */
export async function createExperiment(_: ExpState, form: FormData): Promise<ExpState> {
  const variants = String(form.get('variants') ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [key, weight] = p.split(':').map((x) => x.trim());
      return { key: key ?? '', weight: Number(weight ?? 0) };
    });
  const res = await adminFetch('/v1/admin/experiments', {
    method: 'POST',
    body: {
      key: String(form.get('key') ?? '').trim(),
      description: String(form.get('description') ?? ''),
      variants,
      traffic: Number(form.get('traffic') ?? 100),
    },
  });
  if (!res.ok) return { error: res.message };
  revalidatePath('/experiments');
  return { done: true };
}

export async function setExperiment(form: FormData) {
  const op = String(form.get('op') ?? '');
  if (op !== 'start' && op !== 'stop') return;
  await adminFetch(
    `/v1/admin/experiments/${encodeURIComponent(String(form.get('key') ?? ''))}/${op}`,
    {
      method: 'POST',
    },
  );
  revalidatePath('/experiments');
}
