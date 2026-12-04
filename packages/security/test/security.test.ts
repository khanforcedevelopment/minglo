import { describe, expect, it } from 'vitest';
import {
  REDACTED,
  bucketDistanceKm,
  calculateAge,
  coarsenCoordinate,
  constantTimeEqual,
  isAdult,
  maskEmail,
  redactSensitive,
  containsContactInfo,
} from '../src/index';

describe('age rules', () => {
  const now = new Date('2026-12-03T12:00:00Z');

  it('calculates age around birthdays', () => {
    expect(calculateAge(new Date('2008-12-03T00:00:00Z'), now)).toBe(18);
    expect(calculateAge(new Date('2008-12-04T00:00:00Z'), now)).toBe(17);
  });

  it('rejects users under 18 and future dates', () => {
    expect(isAdult(new Date('2008-12-04T00:00:00Z'), now)).toBe(false);
    expect(isAdult(new Date('2008-12-03T00:00:00Z'), now)).toBe(true);
    expect(isAdult(new Date('2030-01-01T00:00:00Z'), now)).toBe(false);
  });

  it('throws on invalid dates', () => {
    expect(() => calculateAge(new Date('not-a-date'), now)).toThrow();
  });
});

describe('redactSensitive', () => {
  it('redacts nested sensitive keys case-insensitively', () => {
    const input = {
      user: { Email: 'a@b.com', name: 'Ali', tokens: [{ accessToken: 'x' }] },
      password: 'hunter2',
    };
    const out = redactSensitive(input);
    expect(out.password).toBe(REDACTED);
    expect(out.user.Email).toBe(REDACTED);
    expect(out.user.name).toBe('Ali');
    expect(out.user.tokens[0]?.accessToken).toBe(REDACTED);
    expect(input.password).toBe('hunter2');
  });

  it('handles circular references', () => {
    const a: Record<string, unknown> = { name: 'x' };
    a.self = a;
    expect(redactSensitive(a).self).toBe('[Circular]');
  });
});

describe('misc helpers', () => {
  it('compares strings in constant time', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });

  it('masks emails', () => {
    expect(maskEmail('ali@example.com')).toBe('a**@example.com');
    expect(maskEmail('bad')).toBe(REDACTED);
  });

  it('coarsens coordinates and buckets distances', () => {
    expect(coarsenCoordinate(24.860734)).toBe(24.86);
    expect(bucketDistanceKm(0.3)).toBe(1);
    expect(bucketDistanceKm(7.2)).toBe(8);
    expect(bucketDistanceKm(23)).toBe(25);
    expect(bucketDistanceKm(123)).toBe(130);
  });
});

describe('containsContactInfo', () => {
  it('flags emails, phone numbers and messenger handles', () => {
    expect(containsContactInfo('mail me at sara.k@example.com')).toBe(true);
    expect(containsContactInfo('sara (at) example (dot) com')).toBe(true);
    expect(containsContactInfo('call +92 300 123 4567')).toBe(true);
    expect(containsContactInfo('0300-1234567')).toBe(true);
    expect(containsContactInfo('insta: sara_k')).toBe(true);
    expect(containsContactInfo('WhatsApp @ me')).toBe(true);
  });

  it('allows ordinary text', () => {
    expect(containsContactInfo('I love hiking, chai and 90s music.')).toBe(false);
    expect(containsContactInfo('Ran 21 km last week, aiming for 42 next year')).toBe(false);
    expect(containsContactInfo('I run a small Instagram shop for my art')).toBe(false);
  });
});
