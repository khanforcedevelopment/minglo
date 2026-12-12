import {
  compactFallback,
  formatCompact,
  formatDate,
  formatLocale,
  formatNumber,
  formatTime,
} from '@/lib/format';

describe('locale formatting', () => {
  it('forces Western digits for every language', () => {
    expect(formatLocale('ar')).toBe('ar-u-nu-latn');
    expect(formatLocale('ur-PK')).toBe('ur-u-nu-latn');
    for (const lng of ['ar', 'ur', 'en', 'fr']) {
      expect(formatNumber(1234567, lng)).toMatch(/1.?234.?567/);
      expect(formatTime('2026-12-05T09:07:00Z', lng)).toMatch(/\d/);
      expect(formatDate('2026-12-05T09:07:00Z', lng)).toMatch(/2026/);
      expect(formatNumber(9876, lng)).not.toMatch(/[٠-٩۰-۹]/);
    }
  });

  it('shortens counts per language', () => {
    expect(formatCompact(950, 'en')).toBe('950');
    expect(formatCompact(1200, 'en')).toBe('1.2K');
    expect(formatCompact(25_000, 'en')).toBe('25K');
    expect(formatCompact(3_400_000, 'en')).toBe('3.4M');
    expect(formatCompact(1200, 'fr')).toMatch(/1,2\s?k/);
    expect(formatCompact(1200, 'ar')).not.toMatch(/[٠-٩]/);
  });

  it('has an English fallback for engines without compact numbers', () => {
    expect(compactFallback(1200)).toBe('1.2K');
    expect(compactFallback(25_000)).toBe('25K');
    expect(compactFallback(3_400_000)).toBe('3.4M');
  });
});
