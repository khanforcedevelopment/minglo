import i18next from 'i18next';

/**
 * Locale-aware formatting for dates, times and numbers.
 *
 * Decision (Phase 15): digits are always Western (0-9), also in Arabic and Urdu.
 * Phone numbers, codes, prices from the stores and most Gulf and Pakistani apps
 * use Western digits, so mixing two digit systems on one screen is avoided.
 * Month and day names still follow the app language.
 */

/** BCP 47 tag for the app language with Latin digits forced. */
export function formatLocale(language: string = i18next.language || 'en'): string {
  const base = language.slice(0, 2) || 'en';
  return `${base}-u-nu-latn`;
}

function safe<T>(fn: () => T, fallback: () => T): T {
  try {
    return fn();
  } catch {
    return fallback();
  }
}

export function formatTime(value: string | number | Date, language?: string): string {
  const d = new Date(value);
  return safe(
    () => d.toLocaleTimeString(formatLocale(language), { hour: '2-digit', minute: '2-digit' }),
    () => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  );
}

export function formatDate(
  value: string | number | Date,
  language?: string,
  style: 'short' | 'medium' = 'medium',
): string {
  const d = new Date(value);
  return safe(
    () => d.toLocaleDateString(formatLocale(language), { dateStyle: style }),
    () => d.toISOString().slice(0, 10),
  );
}

export function formatDateTime(value: string | number | Date, language?: string): string {
  const d = new Date(value);
  return safe(
    () => d.toLocaleString(formatLocale(language), { dateStyle: 'medium', timeStyle: 'short' }),
    () => d.toISOString().slice(0, 16).replace('T', ' '),
  );
}

export function formatNumber(n: number, language?: string): string {
  return safe(
    () => n.toLocaleString(formatLocale(language)),
    () => String(n),
  );
}

/** 950, 1.2K, 25K, 3.4M — the English short form, used when Intl cannot do compact. */
export function compactFallback(n: number): string {
  if (n < 1000) return String(Math.max(0, Math.floor(n)));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Short counts in the app language ("1.2K", "1,2 k", "1.2 ألف"); Western digits. */
export function formatCompact(n: number, language?: string): string {
  const value = Math.max(0, Math.floor(n));
  if (value < 1000) return String(value);
  return safe(
    () => {
      const out = new Intl.NumberFormat(formatLocale(language), {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(value);
      // Engines without compact support print the full number; use our short form then.
      return /^[\d.,\s  ]+$/.test(out) && out.replace(/\D/g, '').length >= 4
        ? compactFallback(value)
        : out;
    },
    () => compactFallback(value),
  );
}
