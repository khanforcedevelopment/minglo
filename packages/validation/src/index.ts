import { z } from 'zod';
import { MINIMUM_USER_AGE, isAdult } from '@minglo/security';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid email address' }));

/**
 * Password policy: 10–128 chars, at least one letter and one number.
 * Length matters more than composition (NIST 800-63B); breached-password
 * checks are added server-side in Phase 2.
 */
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Include at least one letter and one number');

/** E.164 phone number, e.g. +923001234567. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Enter your number in international format, e.g. +14155550123');

export const otpSchema = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, 'Name is too short')
  .max(40, 'Name is too long')
  .regex(/^[\p{L}\p{M}' .-]+$/u, 'Use letters only');

function isRealCalendarDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** ISO date (YYYY-MM-DD). Enforces the 18+ rule. */
export const dateOfBirthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine(isRealCalendarDate, 'Enter a real date')
  .refine((v) => {
    // zod keeps running refinements after a failed format check, so guard here.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !isRealCalendarDate(v)) return true;
    return isAdult(new Date(`${v}T00:00:00Z`));
  }, `You must be at least ${MINIMUM_USER_AGE} years old to use Minglo`);

export const genderSchema = z.enum(['woman', 'man', 'non_binary', 'other', 'prefer_not_to_say']);
export const interestedInSchema = z.enum(['women', 'men', 'everyone']);
export const relationshipGoalSchema = z.enum([
  'long_term',
  'short_term',
  'friendship',
  'figuring_out',
  'networking',
]);

export const countryCodeSchema = z.string().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password'),
});

export const registrationSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, { message: 'You must accept the Terms and Privacy Policy' }),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
    // Report the mismatch even when other fields (e.g. terms) are invalid,
    // as long as both password values are strings.
    when: (payload) => {
      const v = payload.value as { password?: unknown; confirmPassword?: unknown };
      return typeof v?.password === 'string' && typeof v?.confirmPassword === 'string';
    },
  });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const profileSetupSchema = z.object({
  displayName: displayNameSchema,
  dateOfBirth: dateOfBirthSchema,
  gender: genderSchema,
  interestedIn: interestedInSchema,
  country: countryCodeSchema,
  relationshipGoal: relationshipGoalSchema,
  interests: z.array(z.string().min(1).max(40)).min(3, 'Pick at least 3 interests').max(10),
  bio: z.string().trim().max(500).optional(),
});

/** Cursor pagination query. Limit is always bounded to prevent unbounded queries. */
export const cursorPaginationSchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Client-generated idempotency key (UUID v4/v7 or 16–128 url-safe chars). */
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

export type LoginInput = z.infer<typeof loginSchema>;
export type RegistrationInput = z.infer<typeof registrationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ProfileSetupInput = z.infer<typeof profileSetupSchema>;
export type CursorPaginationInput = z.infer<typeof cursorPaginationSchema>;

/** Converts a zod error into a `{ field: message }` map for forms. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

export { z };
