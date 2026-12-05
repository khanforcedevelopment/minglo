import { createHash } from 'node:crypto';

export interface Variant {
  key: string;
  weight: number;
}

/** Uniform number in [0, 1) from a stable hash, so assignment needs no storage. */
function unit(seed: string): number {
  return createHash('sha256').update(seed).digest().readUInt32BE(0) / 2 ** 32;
}

/**
 * Deterministic variant for a member. Members outside the traffic share get
 * the first variant (control) and `inExperiment: false`, so they are never
 * recorded as exposed.
 */
export function assignVariant(
  experimentKey: string,
  userId: string,
  variants: Variant[],
  traffic: number,
): { variant: string; inExperiment: boolean } {
  const control = variants[0]?.key ?? 'control';
  if (unit(`traffic:${experimentKey}:${userId}`) * 100 >= traffic) {
    return { variant: control, inExperiment: false };
  }
  const total = variants.reduce((n, v) => n + Math.max(0, v.weight), 0);
  if (total <= 0) return { variant: control, inExperiment: false };
  let point = unit(`variant:${experimentKey}:${userId}`) * total;
  for (const v of variants) {
    point -= Math.max(0, v.weight);
    if (point < 0) return { variant: v.key, inExperiment: true };
  }
  return { variant: variants[variants.length - 1]!.key, inExperiment: true };
}
