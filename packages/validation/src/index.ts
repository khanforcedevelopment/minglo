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

/* ------------------------------------------------------------------ */
/* Phase 2: authentication request schemas (shared by API and mobile) */
/* ------------------------------------------------------------------ */

export const devicePlatformSchema = z.enum(['android', 'ios', 'web', 'unknown']);

/** Describes the app installation. installationId is generated once per install and kept in SecureStore. */
export const deviceInfoSchema = z.object({
  installationId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, 'Invalid installation id'),
  platform: devicePlatformSchema,
  model: z.string().trim().max(80).optional(),
  osVersion: z.string().trim().max(40).optional(),
  appVersion: z.string().trim().max(40).optional(),
});

export const discoveryPreferencesSchema = z
  .object({
    interestedIn: interestedInSchema,
    ageMin: z.number().int().min(MINIMUM_USER_AGE).max(99).default(MINIMUM_USER_AGE),
    ageMax: z.number().int().min(MINIMUM_USER_AGE).max(99).default(60),
    maxDistanceKm: z.number().int().min(1).max(500).default(80),
  })
  .refine((v) => v.ageMin <= v.ageMax, {
    message: 'Minimum age must not exceed maximum age',
    path: ['ageMax'],
  });

export const interestSlugSchema = z.string().regex(/^[a-z0-9_]{2,40}$/);

/** Profile data every new account must provide at registration. */
export const registrationProfileSchema = z.object({
  displayName: displayNameSchema,
  dateOfBirth: dateOfBirthSchema,
  gender: genderSchema,
  countryCode: countryCodeSchema,
  relationshipGoal: relationshipGoalSchema.optional(),
  interests: z.array(interestSlugSchema).max(10).optional(),
  bio: z.string().trim().max(500).optional(),
  preferences: discoveryPreferencesSchema,
  acceptTerms: z.literal(true, { message: 'You must accept the Terms and Privacy Policy' }),
  locale: z.enum(['en', 'ar', 'ur', 'es', 'fr', 'pt']).optional(),
});

const captchaTokenSchema = z.string().min(1).max(4096).optional();

export const registerEmailRequestSchema = registrationProfileSchema.extend({
  email: emailSchema,
  password: passwordSchema,
  device: deviceInfoSchema,
  captchaToken: captchaTokenSchema,
});

export const registerPhoneRequestSchema = registrationProfileSchema.extend({
  phone: phoneSchema,
  device: deviceInfoSchema,
  captchaToken: captchaTokenSchema,
});

export const challengeIdSchema = z.uuid({ message: 'Invalid challenge' });

export const otpVerifyRequestSchema = z.object({
  challengeId: challengeIdSchema,
  code: otpSchema,
  device: deviceInfoSchema.optional(),
});

export const otpResendRequestSchema = z.object({ challengeId: challengeIdSchema });

export const emailLoginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(128),
  device: deviceInfoSchema,
  captchaToken: captchaTokenSchema,
});

export const phoneLoginRequestSchema = z.object({
  phone: phoneSchema,
  device: deviceInfoSchema,
  captchaToken: captchaTokenSchema,
});

export const recoveryCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/, 'Invalid recovery code');

export const mfaVerifyRequestSchema = z
  .object({
    mfaToken: z.string().min(20).max(4096),
    code: otpSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Provide either an authenticator code or a recovery code',
    path: ['code'],
  });

export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(20).max(512),
});

export const forgotPasswordRequestSchema = z
  .object({
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    captchaToken: captchaTokenSchema,
  })
  .refine((v) => Boolean(v.email) !== Boolean(v.phone), {
    message: 'Provide an email or a phone number',
    path: ['email'],
  });

export const resetPasswordRequestSchema = z.object({
  challengeId: challengeIdSchema,
  code: otpSchema,
  newPassword: passwordSchema,
});

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export const googleLoginRequestSchema = z.object({
  idToken: z.string().min(20).max(8192),
  device: deviceInfoSchema,
});

export const appleLoginRequestSchema = z.object({
  identityToken: z.string().min(20).max(8192),
  /** The raw nonce whose SHA-256 was passed to Sign in with Apple. */
  rawNonce: z.string().min(16).max(128),
  device: deviceInfoSchema,
});

export const socialCompleteRequestSchema = registrationProfileSchema.extend({
  socialToken: z.string().min(20).max(4096),
  device: deviceInfoSchema,
});

export const totpCodeRequestSchema = z.object({ code: otpSchema });

export const changeEmailRequestSchema = z.object({ email: emailSchema });
export const changePhoneRequestSchema = z.object({ phone: phoneSchema });

export const accountDeletionRequestSchema = z.object({
  /** Required for accounts with a password; OTP-only accounts confirm with a challenge instead. */
  password: z.string().min(1).max(128).optional(),
  reason: z.string().trim().max(500).optional(),
});

export type DeviceInfo = z.infer<typeof deviceInfoSchema>;
export type DiscoveryPreferencesInput = z.infer<typeof discoveryPreferencesSchema>;
export type RegistrationProfileInput = z.infer<typeof registrationProfileSchema>;
export type RegisterEmailRequest = z.infer<typeof registerEmailRequestSchema>;
export type RegisterPhoneRequest = z.infer<typeof registerPhoneRequestSchema>;
export type OtpVerifyRequest = z.infer<typeof otpVerifyRequestSchema>;
export type EmailLoginRequest = z.infer<typeof emailLoginRequestSchema>;
export type PhoneLoginRequest = z.infer<typeof phoneLoginRequestSchema>;
export type MfaVerifyRequest = z.infer<typeof mfaVerifyRequestSchema>;
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type GoogleLoginRequest = z.infer<typeof googleLoginRequestSchema>;
export type AppleLoginRequest = z.infer<typeof appleLoginRequestSchema>;
export type SocialCompleteRequest = z.infer<typeof socialCompleteRequestSchema>;
export type AccountDeletionRequest = z.infer<typeof accountDeletionRequestSchema>;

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
