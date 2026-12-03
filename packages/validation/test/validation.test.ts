import { describe, expect, it } from 'vitest';
import {
  cursorPaginationSchema,
  dateOfBirthSchema,
  emailSchema,
  fieldErrors,
  idempotencyKeySchema,
  otpSchema,
  passwordSchema,
  phoneSchema,
  profileSetupSchema,
  registrationSchema,
} from '../src/index';

function yearsAgo(years: number, extraDays = 0): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + extraDays);
  return d.toISOString().slice(0, 10);
}

describe('validation schemas', () => {
  it('normalises emails', () => {
    expect(emailSchema.parse('  Ali@Example.COM ')).toBe('ali@example.com');
    expect(emailSchema.safeParse('nope').success).toBe(false);
  });

  it('enforces password policy', () => {
    expect(passwordSchema.safeParse('short1').success).toBe(false);
    expect(passwordSchema.safeParse('longpassword').success).toBe(false);
    expect(passwordSchema.safeParse('longpassword1').success).toBe(true);
  });

  it('validates phone and OTP formats', () => {
    expect(phoneSchema.safeParse('+923001234567').success).toBe(true);
    expect(phoneSchema.safeParse('03001234567').success).toBe(false);
    expect(otpSchema.safeParse('123456').success).toBe(true);
    expect(otpSchema.safeParse('12345a').success).toBe(false);
  });

  it('blocks users under 18', () => {
    expect(dateOfBirthSchema.safeParse(yearsAgo(18, 1)).success).toBe(false);
    expect(dateOfBirthSchema.safeParse(yearsAgo(18, -1)).success).toBe(true);
    expect(dateOfBirthSchema.safeParse('2000-02-31').success).toBe(false);
    expect(dateOfBirthSchema.safeParse('31/01/2000').success).toBe(false);
  });

  it('requires matching passwords and accepted terms', () => {
    const result = registrationSchema.safeParse({
      email: 'a@b.com',
      password: 'longpassword1',
      confirmPassword: 'different1234',
      acceptTerms: false,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = fieldErrors(result.error);
      expect(errors.confirmPassword).toBe('Passwords do not match');
      expect(errors.acceptTerms).toBeDefined();
    }
  });

  it('validates profile setup', () => {
    const ok = profileSetupSchema.safeParse({
      displayName: 'Ayesha',
      dateOfBirth: yearsAgo(25),
      gender: 'woman',
      interestedIn: 'men',
      country: 'PK',
      relationshipGoal: 'long_term',
      interests: ['travel', 'music', 'coffee'],
    });
    expect(ok.success).toBe(true);
  });

  it('bounds pagination and idempotency keys', () => {
    expect(cursorPaginationSchema.parse({}).limit).toBe(20);
    expect(cursorPaginationSchema.safeParse({ limit: 1000 }).success).toBe(false);
    expect(idempotencyKeySchema.safeParse('0190f5c2-7a51-7cc0-b2a4-6a0d1b8a3c11').success).toBe(
      true,
    );
    expect(idempotencyKeySchema.safeParse('short').success).toBe(false);
  });
});
