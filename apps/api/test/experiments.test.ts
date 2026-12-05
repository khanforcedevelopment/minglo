import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assignVariant } from '../src/experiments/assign';

const AB = [
  { key: 'control', weight: 50 },
  { key: 'b', weight: 50 },
];

describe('experiment assignment', () => {
  it('is stable for the same member and experiment', () => {
    const id = randomUUID();
    const first = assignVariant('feed.layout', id, AB, 100);
    for (let i = 0; i < 5; i++) expect(assignVariant('feed.layout', id, AB, 100)).toEqual(first);
  });

  it('splits roughly by weight and respects traffic', () => {
    const counts: Record<string, number> = { control: 0, b: 0, c: 0 };
    let inside = 0;
    const variants = [
      { key: 'control', weight: 50 },
      { key: 'b', weight: 30 },
      { key: 'c', weight: 20 },
    ];
    for (let i = 0; i < 20_000; i++) {
      const r = assignVariant('x.test', randomUUID(), variants, 40);
      if (r.inExperiment) {
        inside++;
        counts[r.variant]!++;
      } else expect(r.variant).toBe('control');
    }
    expect(inside / 20_000).toBeGreaterThan(0.37);
    expect(inside / 20_000).toBeLessThan(0.43);
    expect(counts.b! / inside).toBeGreaterThan(0.27);
    expect(counts.b! / inside).toBeLessThan(0.33);
    expect(counts.c! / inside).toBeGreaterThan(0.17);
    expect(counts.c! / inside).toBeLessThan(0.23);
  });

  it('puts nobody in an experiment at 0 % traffic', () => {
    expect(assignVariant('y.test', randomUUID(), AB, 0)).toEqual({
      variant: 'control',
      inExperiment: false,
    });
  });
});
