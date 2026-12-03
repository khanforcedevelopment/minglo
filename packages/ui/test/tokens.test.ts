import { describe, expect, it } from 'vitest';
import { contrastRatio, darkColors, gradients, lightColors, meetsWcagAA } from '../src/index';

describe('contrast helpers', () => {
  it('computes known ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});

describe.each([
  ['dark', darkColors],
  ['light', lightColors],
] as const)('%s theme accessibility', (_name, c) => {
  it('primary and secondary text meet AA on background and surfaces', () => {
    for (const bg of [c.background, c.surface, c.surfaceElevated]) {
      expect(meetsWcagAA(c.textPrimary, bg)).toBe(true);
      expect(meetsWcagAA(c.textSecondary, bg)).toBe(true);
      expect(meetsWcagAA(c.textMuted, bg)).toBe(true);
    }
  });

  it('text on brand colors meets AA', () => {
    expect(meetsWcagAA(c.textOnBrand, c.primary)).toBe(true);
    expect(meetsWcagAA(c.textOnBrand, c.primaryPressed)).toBe(true);
  });

  it('links and status colors are readable on background', () => {
    for (const fg of [c.textLink, c.danger, c.success, c.accent]) {
      expect(meetsWcagAA(fg, c.background, true)).toBe(true);
    }
  });
});

describe('gradients', () => {
  it('white text is AA on every stop of the brand gradient', () => {
    for (const stop of gradients.brand) {
      expect(meetsWcagAA('#FFFFFF', stop)).toBe(true);
    }
  });
});
