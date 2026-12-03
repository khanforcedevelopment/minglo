import { describe, expect, it } from 'vitest';
import { isDisposableEmail, maskPhone, normalizeEmail } from '../src/index';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUrl,
  generateNumericCode,
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  open,
  randomToken,
  seal,
  totpCode,
  totpStep,
  verifyTotp,
} from '../src/node';

const KEY = Buffer.alloc(32, 7).toString('base64');
// RFC 6238 appendix B secret ("12345678901234567890").
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('node security helpers', () => {
  it('round-trips base32', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
  });

  it('matches RFC 6238 SHA-1 test vectors (6-digit truncation)', () => {
    expect(totpCode(RFC_SECRET, totpStep(new Date(59_000)))).toBe('287082');
    expect(totpCode(RFC_SECRET, totpStep(new Date(1_111_111_109_000)))).toBe('081804');
    expect(totpCode(RFC_SECRET, totpStep(new Date(2_000_000_000_000)))).toBe('279037');
  });

  it('verifies TOTP within the window and rejects replays', () => {
    const secret = generateTotpSecret();
    const now = new Date('2026-12-03T12:00:00Z');
    const code = totpCode(secret, totpStep(now));
    const step = verifyTotp(secret, code, { now });
    expect(step).toBe(totpStep(now));
    expect(verifyTotp(secret, code, { now, lastUsedStep: step })).toBeNull();
    expect(verifyTotp(secret, '12345', { now })).toBeNull();
    const old = totpCode(secret, totpStep(now) - 5);
    expect(verifyTotp(secret, old, { now })).toBeNull();
  });

  it('seals and opens with associated data, and detects tampering', () => {
    const sealed = seal('secret-value', KEY, 'user-1');
    expect(sealed).not.toContain('secret-value');
    expect(open(sealed, KEY, 'user-1')).toBe('secret-value');
    expect(() => open(sealed, KEY, 'user-2')).toThrow();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => open(parts.join('.'), KEY, 'user-1')).toThrow();
  });

  it('generates codes and tokens of the expected shape', () => {
    expect(generateNumericCode()).toMatch(/^\d{6}$/);
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(normalizeRecoveryCode(' AB12-cd34-EF56 ')).toBe('ab12cd34ef56');
    expect(buildOtpauthUrl('ABC', 'a@b.com')).toContain(
      'otpauth://totp/Minglo%3Aa%40b.com?secret=ABC',
    );
  });

  it('normalises emails for duplicate detection', () => {
    expect(normalizeEmail(' J.O.H.N+dating@GMail.com ')).toBe('john@gmail.com');
    expect(normalizeEmail('john@googlemail.com')).toBe('john@gmail.com');
    expect(normalizeEmail('first.last+x@example.com')).toBe('first.last@example.com');
    expect(isDisposableEmail('a@mailinator.com')).toBe(true);
    expect(isDisposableEmail('a@example.com')).toBe(false);
    expect(maskPhone('+923001234567')).toBe('+92••••••4567');
  });
});
