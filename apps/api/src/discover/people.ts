import type { PersonSummary, PublicProfile } from '@minglo/types';
import { Errors } from '../common/app-error';

export const toPerson = (p: PublicProfile, at: Date | string): PersonSummary => ({
  userId: p.userId,
  displayName: p.displayName,
  age: p.age,
  verified: p.verified,
  photoUrl: p.photos[0]?.thumbUrl ?? p.photos[0]?.url ?? null,
  at: typeof at === 'string' ? at : at.toISOString(),
});

/** Opaque keyset cursor: `k` is the sort key of the last row, `id` the tie breaker. */
export interface KeysetCursor {
  k: string | number | null;
  id: string;
  /** Sort the cursor was issued for. */
  s?: string;
  /** Snapshot time (scored feeds). */
  t?: string;
}

export const encodeKeyset = (c: KeysetCursor) =>
  Buffer.from(JSON.stringify(c)).toString('base64url');

export function decodeKeyset(raw: string | undefined): KeysetCursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as KeysetCursor;
    const kOk = c.k === null || typeof c.k === 'number' || typeof c.k === 'string';
    if (!kOk || typeof c.id !== 'string' || !/^[0-9a-f-]{36}$/.test(c.id)) {
      throw new Error('bad cursor');
    }
    if (typeof c.k === 'string' && Number.isNaN(Date.parse(c.k))) throw new Error('bad cursor');
    if (c.t !== undefined && Number.isNaN(Date.parse(c.t))) throw new Error('bad cursor');
    return c;
  } catch {
    throw Errors.validation({ cursor: 'Invalid cursor' });
  }
}

export const utcDay = () => new Date().toISOString().slice(0, 10);
