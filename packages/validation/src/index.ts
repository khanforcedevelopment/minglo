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

/* ------------------------------------------------------------------ */
/* Phase 3: profiles, media and verification                          */
/* ------------------------------------------------------------------ */

/** ISO 639-1 language codes offered in the profile editor. */
export const PROFILE_LANGUAGE_CODES = [
  'ar',
  'bn',
  'de',
  'en',
  'es',
  'fa',
  'fil',
  'fr',
  'gu',
  'ha',
  'he',
  'hi',
  'id',
  'it',
  'ja',
  'ko',
  'ms',
  'nl',
  'pa',
  'pl',
  'ps',
  'pt',
  'ro',
  'ru',
  'sd',
  'so',
  'sv',
  'sw',
  'ta',
  'te',
  'th',
  'tr',
  'uk',
  'ur',
  'vi',
  'yo',
  'zh',
] as const;

export const MAX_PROFILE_PHOTOS = 9;
export const MAX_PROMPT_ANSWERS = 3;
export const INTRO_VIDEO_MAX_SECONDS = 30;
export const INTRO_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

export const profileLanguageSchema = z.enum(PROFILE_LANGUAGE_CODES);
export const hobbySchema = z
  .string()
  .trim()
  .min(2)
  .max(30)
  .regex(/^[\p{L}\p{M}\p{N}' &.-]+$/u, 'Use letters and numbers only');

/** Partial profile update. Date of birth is fixed after sign-up (age integrity). */
export const profileUpdateSchema = z
  .object({
    displayName: displayNameSchema,
    gender: genderSchema,
    pronouns: optionalText(30),
    bio: optionalText(500),
    countryCode: countryCodeSchema,
    city: optionalText(80),
    relationshipGoal: relationshipGoalSchema.nullable(),
    occupation: optionalText(80),
    education: optionalText(80),
    heightCm: z.number().int().min(90).max(250).nullable(),
    languages: z.array(profileLanguageSchema).max(10),
    interests: z.array(interestSlugSchema).max(10),
    hobbies: z.array(hobbySchema).max(10),
  })
  .partial()
  .strict();

export const preferencesUpdateSchema = z
  .object({
    interestedIn: interestedInSchema,
    ageMin: z.number().int().min(MINIMUM_USER_AGE).max(99),
    ageMax: z.number().int().min(MINIMUM_USER_AGE).max(99),
    maxDistanceKm: z.number().int().min(1).max(500),
  })
  .partial()
  .strict()
  .refine((v) => v.ageMin === undefined || v.ageMax === undefined || v.ageMin <= v.ageMax, {
    message: 'Minimum age must not exceed maximum age',
    path: ['ageMax'],
  });

/** Visibility and privacy switches. */
export const privacyUpdateSchema = z
  .object({
    showInDiscovery: z.boolean(),
    hideDistance: z.boolean(),
    hideOnlineStatus: z.boolean(),
    incognito: z.boolean(),
    paused: z.boolean(),
  })
  .partial()
  .strict();

/** Device location; stored server-side only and never returned to anyone. */
export const locationUpdateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  countryCode: countryCodeSchema,
  city: optionalText(80),
});

export const promptAnswersSchema = z.object({
  answers: z
    .array(z.object({ prompt: interestSlugSchema, answer: z.string().trim().min(1).max(200) }))
    .max(MAX_PROMPT_ANSWERS)
    .refine(
      (a) => new Set(a.map((x) => x.prompt)).size === a.length,
      'Each prompt can be used once',
    ),
});

export const uploadKindSchema = z.enum(['photo', 'video', 'selfie', 'voice']);
/** HEIC is converted to JPEG on the device before upload. */
export const imageContentTypeSchema = z.enum(['image/jpeg', 'image/png', 'image/webp']);
export const videoContentTypeSchema = z.enum(['video/mp4', 'video/quicktime']);
/** Voice notes are AAC in an MP4 container (.m4a). */
export const audioContentTypeSchema = z.enum(['audio/mp4']);
export const VOICE_NOTE_MAX_BYTES = 5 * 1024 * 1024;

export const createUploadSchema = z
  .object({
    kind: uploadKindSchema,
    contentType: z.union([imageContentTypeSchema, videoContentTypeSchema, audioContentTypeSchema]),
    byteSize: z.number().int().min(1),
  })
  .superRefine((v, ctx) => {
    const family = v.contentType.split('/')[0];
    const expected = v.kind === 'video' ? 'video' : v.kind === 'voice' ? 'audio' : 'image';
    if (family !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['contentType'],
        message: 'File type does not match upload kind',
      });
    }
    const max =
      v.kind === 'video'
        ? INTRO_VIDEO_MAX_BYTES
        : v.kind === 'voice'
          ? VOICE_NOTE_MAX_BYTES
          : PHOTO_MAX_BYTES;
    if (v.byteSize > max) {
      ctx.addIssue({ code: 'custom', path: ['byteSize'], message: 'File is too large' });
    }
  });

/** Crop rectangle as fractions of the original image (0–1). */
export const cropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().gt(0).max(1),
    height: z.number().gt(0).max(1),
  })
  .refine(
    (c) => c.x + c.width <= 1.0001 && c.y + c.height <= 1.0001,
    'Crop must stay inside the image',
  );

export const addPhotoSchema = z.object({ uploadId: z.uuid(), crop: cropSchema.optional() });
export const reorderPhotosSchema = z.object({
  photoIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_PROFILE_PHOTOS)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate photo'),
});
export const introVideoSchema = z.object({ uploadId: z.uuid() });
export const selfieVerificationSchema = z.object({ uploadId: z.uuid(), challengeId: z.uuid() });

export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type PreferencesUpdateInput = z.infer<typeof preferencesUpdateSchema>;
export type PrivacyUpdateInput = z.infer<typeof privacyUpdateSchema>;
export type LocationUpdateInput = z.infer<typeof locationUpdateSchema>;
export type PromptAnswersInput = z.infer<typeof promptAnswersSchema>;
export type CreateUploadInput = z.infer<typeof createUploadSchema>;
export type CropInput = z.infer<typeof cropSchema>;

/* ------------------------------ Phase 4: Match ----------------------------- */

export const swipeActionSchema = z.enum(['pass', 'like', 'super_like']);
export const swipeSchema = z.object({ targetId: z.uuid(), action: swipeActionSchema }).strict();

export const matchCandidatesQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

/** Saved discovery filters. Age, gender and distance live in the dating preferences. */
export const matchFiltersSchema = z
  .object({
    countryCodes: z.array(countryCodeSchema).max(20),
    city: z.string().trim().max(80).nullable(),
    onlineOnly: z.boolean(),
    recentlyActive: z.boolean(),
    verifiedOnly: z.boolean(),
    languages: z.array(profileLanguageSchema).max(10),
    interests: z.array(interestSlugSchema).max(10),
    relationshipGoals: z.array(relationshipGoalSchema).max(5),
  })
  .partial()
  .strict();

export const reportReasonSchema = z.enum([
  'fake_profile',
  'inappropriate_content',
  'harassment',
  'spam_scam',
  'underage',
  'hate',
  'offline_behaviour',
  'other',
]);

export const reportUserSchema = z
  .object({
    userId: z.uuid(),
    reason: reportReasonSchema,
    details: z.string().trim().max(1000).optional(),
    context: z.enum(['profile', 'match', 'message', 'live', 'post']).default('profile'),
    alsoBlock: z.boolean().default(false),
  })
  .strict();

export const blockUserSchema = z.object({ userId: z.uuid() }).strict();

export type SwipeInput = z.infer<typeof swipeSchema>;
export type MatchFiltersInput = z.infer<typeof matchFiltersSchema>;
export type ReportUserInput = z.infer<typeof reportUserSchema>;
export type ReportUserRequest = z.input<typeof reportUserSchema>;
export type ReportReason = z.infer<typeof reportReasonSchema>;

/* ------------------------------- Discover (Phase 5) ------------------------------- */

const queryList = <T extends z.ZodTypeAny>(item: T, max: number) =>
  z.preprocess(
    (v) =>
      typeof v === 'string'
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : v,
    z.array(item).max(max),
  );

const queryBool = z.preprocess(
  (v) => (v === 'true' ? true : v === 'false' ? false : v),
  z.boolean(),
);

export const discoverSectionSchema = z.enum([
  'for_you',
  'nearby',
  'online',
  'new',
  'worldwide',
  'verified',
]);
export const discoverModeSchema = z.enum(['dating', 'friendship']);
export const discoverSortSchema = z.enum(['recommended', 'distance', 'active', 'newest']);

export const discoverQuerySchema = z
  .object({
    section: discoverSectionSchema.default('for_you'),
    mode: discoverModeSchema.default('dating'),
    sort: discoverSortSchema.optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(30).default(20),
    countryCodes: queryList(countryCodeSchema, 20).optional(),
    city: z.string().trim().min(1).max(80).optional(),
    distanceKm: z.coerce.number().int().min(1).max(500).optional(),
    onlineOnly: queryBool.optional(),
    verifiedOnly: queryBool.optional(),
    ageMin: z.coerce.number().int().min(18).max(99).optional(),
    ageMax: z.coerce.number().int().min(18).max(99).optional(),
    languages: queryList(profileLanguageSchema, 10).optional(),
    interests: queryList(interestSlugSchema, 10).optional(),
    goals: queryList(relationshipGoalSchema, 5).optional(),
  })
  .strict()
  .refine((q) => q.ageMin === undefined || q.ageMax === undefined || q.ageMin <= q.ageMax, {
    message: 'ageMin must not exceed ageMax',
    path: ['ageMin'],
  });

export const discoverSearchSchema = z
  .object({
    q: z.string().trim().min(2).max(50),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(30).default(20),
  })
  .strict();

export const peopleQuerySchema = z
  .object({
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
  })
  .strict();

export const requestBoxSchema = z
  .object({ box: z.enum(['incoming', 'outgoing']).default('incoming') })
  .strict();

export const discoverSettingsSchema = z
  .object({
    mode: z.enum(['dating', 'friendship', 'both']),
    shareVisits: z.boolean(),
    messageRequests: z.enum(['everyone', 'verified', 'nobody']),
    friendRequests: z.enum(['everyone', 'nobody']),
  })
  .partial()
  .strict();

export const friendRequestSchema = z.object({ userId: z.string().uuid() }).strict();

export const messageRequestSchema = z
  .object({ userId: z.string().uuid(), body: z.string().trim().min(1).max(300) })
  .strict();

export type DiscoverQueryInput = z.infer<typeof discoverQuerySchema>;
export type DiscoverQueryRequest = z.input<typeof discoverQuerySchema>;
export type DiscoverSettingsInput = z.infer<typeof discoverSettingsSchema>;
export type MessageRequestInput = z.infer<typeof messageRequestSchema>;

/* ------------------------------- Social (Phase 6) ------------------------------- */

export const postVisibilitySchema = z.enum(['public', 'followers', 'friends', 'private']);
export const reactionKindSchema = z.enum(['like', 'love', 'haha', 'wow', 'sad', 'celebrate']);
export const MAX_POST_PHOTOS = 10;

export const createPostSchema = z
  .object({
    body: z.string().trim().max(2000).optional(),
    visibility: postVisibilitySchema.default('public'),
    mediaUploadIds: z.array(z.string().uuid()).max(MAX_POST_PHOTOS).default([]),
    community: z
      .string()
      .regex(/^[a-z0-9_]{2,40}$/)
      .optional(),
    mentions: z.array(z.string().uuid()).max(10).default([]),
  })
  .strict()
  .refine((p) => (p.body && p.body.length > 0) || p.mediaUploadIds.length > 0, {
    message: 'Write something or add a photo or video',
    path: ['body'],
  });

export const updatePostSchema = z
  .object({
    body: z.string().trim().max(2000).optional(),
    visibility: postVisibilitySchema.optional(),
  })
  .strict();

export const sharePostSchema = z
  .object({
    body: z.string().trim().max(500).optional(),
    visibility: postVisibilitySchema.default('public'),
  })
  .strict();

export const reactSchema = z.object({ reaction: reactionKindSchema.default('like') }).strict();

export const commentSchema = z
  .object({
    body: z.string().trim().min(1).max(1000),
    parentId: z.string().uuid().optional(),
  })
  .strict();

export const reportPostSchema = z
  .object({
    reason: reportReasonSchema,
    details: z.string().trim().max(1000).optional(),
  })
  .strict();

export const socialSettingsSchema = z.object({ showInRankings: z.boolean() }).strict();

/** Lower-case ASCII hashtags (`#word`), unique, at most 20. */
export function extractHashtags(text: string | null | undefined): string[] {
  if (!text) return [];
  const tags = new Set<string>();
  for (const m of text.matchAll(/(^|[^\w&])#([A-Za-z0-9_]{1,50})(?![A-Za-z0-9_])/g)) {
    const tag = m[2]!.toLowerCase();
    if (!/^\d+$/.test(tag)) tags.add(tag);
    if (tags.size >= 20) break;
  }
  return [...tags];
}

/* ----------------------------- Messaging (Phase 7) ----------------------------- */

/** Built-in sticker set (original artwork drawn in the app). */
export const STICKER_IDS = [
  'hello_wave',
  'coffee_date',
  'big_laugh',
  'heart_eyes',
  'high_five',
  'good_night',
  'thinking',
  'party',
  'thank_you',
  'miss_you',
  'hug',
  'on_fire',
] as const;
export const stickerIdSchema = z.enum(STICKER_IDS);

export const MESSAGE_MAX_CHARS = 4000;
export const MESSAGE_REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'] as const;

export const sendMessageSchema = z
  .object({
    /** Client-generated idempotency key; retries with the same key return the first message. */
    clientId: z.uuid(),
    kind: z.enum(['text', 'sticker', 'photo', 'video', 'voice']),
    body: z.string().trim().min(1).max(MESSAGE_MAX_CHARS).optional(),
    sticker: stickerIdSchema.optional(),
    mediaUploadId: z.uuid().optional(),
    replyToId: z.uuid().optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    if (m.kind === 'text') {
      need(!!m.body, 'body', 'Write a message');
      need(!m.sticker && !m.mediaUploadId, 'kind', 'A text message has text only');
    } else if (m.kind === 'sticker') {
      need(!!m.sticker, 'sticker', 'Choose a sticker');
      need(!m.body && !m.mediaUploadId, 'kind', 'A sticker message has a sticker only');
    } else {
      need(!!m.mediaUploadId, 'mediaUploadId', 'Attach a file');
      need(!m.sticker, 'kind', 'Media messages cannot have a sticker');
      need(m.kind !== 'voice' || !m.body, 'body', 'Voice notes have no caption');
      if (m.body) need(m.body.length <= 1000, 'body', 'Captions are up to 1000 characters');
    }
  });

export const messageReactionSchema = z.object({ emoji: z.enum(MESSAGE_REACTIONS) }).strict();

export const receiptsSchema = z
  .object({
    deliveredSeq: z.number().int().min(0).optional(),
    readSeq: z.number().int().min(0).optional(),
  })
  .strict()
  .refine((r) => r.deliveredSeq !== undefined || r.readSeq !== undefined, {
    message: 'Send deliveredSeq or readSeq',
  });

export const conversationSettingsSchema = z
  .object({
    archived: z.boolean().optional(),
    /** Minutes to mute for; 0 unmutes; -1 mutes until turned back on. */
    muteMinutes: z
      .number()
      .int()
      .min(-1)
      .max(60 * 24 * 365)
      .optional(),
  })
  .strict();

export const openConversationSchema = z.object({ userId: z.uuid() }).strict();
export const removePushTokenSchema = z.object({ token: z.string().min(10).max(300) }).strict();

export const messagingSettingsSchema = z.object({ readReceipts: z.boolean() }).strict();

export const conversationListQuerySchema = z
  .object({
    cursor: z.string().max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
    archived: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    q: z.string().trim().min(2).max(50).optional(),
  })
  .strict();

export const messageListQuerySchema = z
  .object({
    /** Older history: messages with seq < before. */
    before: z.coerce.number().int().min(1).optional(),
    /** Sync after reconnecting: messages with seq > after, oldest first. */
    after: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
  .refine((q) => q.before === undefined || q.after === undefined, {
    message: 'Use before or after, not both',
  });

export const pushTokenSchema = z
  .object({
    token: z.string().min(10).max(300),
    platform: z.enum(['android', 'ios']),
  })
  .strict();

export const reportMessageSchema = z
  .object({
    reason: reportReasonSchema,
    details: z.string().trim().max(1000).optional(),
    alsoBlock: z.boolean().default(false),
  })
  .strict();

export const startCallSchema = z
  .object({
    conversationId: z.uuid(),
    kind: z.enum(['audio', 'video']),
  })
  .strict();

export const endCallSchema = z
  .object({
    /** Why the app hung up; `network` and `error` count as provider failures. */
    reason: z.enum(['hangup', 'network', 'error', 'permission']).default('hangup'),
    /** Worst network quality seen (provider scale: 0 unknown, 1 excellent … 6 down). */
    worstQuality: z.number().int().min(0).max(8).optional(),
  })
  .strict();

export const callListQuerySchema = z
  .object({
    cursor: z.string().max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
    missed: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .strict();

export const reportCallSchema = reportMessageSchema;

export type StartCallInput = z.infer<typeof startCallSchema>;
export type EndCallInput = z.infer<typeof endCallSchema>;
export type EndCallRequest = z.input<typeof endCallSchema>;
export type CallListQuery = z.infer<typeof callListQuerySchema>;

export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type ReceiptsInput = z.infer<typeof receiptsSchema>;
export type ConversationSettingsInput = z.infer<typeof conversationSettingsSchema>;
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;
export type PushTokenInput = z.infer<typeof pushTokenSchema>;
export type ReportMessageInput = z.infer<typeof reportMessageSchema>;
export type ReportMessageRequest = z.input<typeof reportMessageSchema>;
export type StickerId = z.infer<typeof stickerIdSchema>;
export type MessageReactionEmoji = (typeof MESSAGE_REACTIONS)[number];

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type CreatePostRequest = z.input<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type SharePostInput = z.infer<typeof sharePostSchema>;
export type CommentInput = z.infer<typeof commentSchema>;
export type ReportPostInput = z.infer<typeof reportPostSchema>;

/* ------------------------------ Live (Phase 9) ----------------------------- */

export const startLiveSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    /** The host confirmed the live safety rules before going live. */
    acceptRules: z.literal(true),
  })
  .strict();

export const liveListQuerySchema = z
  .object({
    tab: z.enum(['popular', 'new', 'nearby', 'following']).default('popular'),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    cursor: z.string().max(300).optional(),
    limit: z.coerce.number().int().min(1).max(30).default(20),
  })
  .strict();

export const liveCommentSchema = z.object({ body: z.string().trim().min(1).max(200) }).strict();

export const liveCommentsQuerySchema = z
  .object({
    cursor: z.string().max(300).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
  })
  .strict();

export const liveLikesSchema = z.object({ count: z.number().int().min(1).max(50) }).strict();

export const liveSettingsSchema = z.object({ commentsEnabled: z.boolean() }).strict();

export const liveModerateSchema = z
  .object({
    action: z.enum(['mute', 'unmute', 'remove']),
    userId: z.uuid(),
  })
  .strict();

export const liveGuestDecisionSchema = z.object({ accept: z.boolean() }).strict();

export const reportLiveSchema = reportMessageSchema;

export type StartLiveInput = z.infer<typeof startLiveSchema>;
export type LiveListQuery = z.infer<typeof liveListQuerySchema>;
export type LiveListRequest = Omit<z.input<typeof liveListQuerySchema>, 'limit'> & {
  limit?: number;
};
export type LiveCommentInput = z.infer<typeof liveCommentSchema>;
export type LiveCommentsQuery = z.infer<typeof liveCommentsQuerySchema>;
export type LiveLikesInput = z.infer<typeof liveLikesSchema>;
export type LiveSettingsInput = z.infer<typeof liveSettingsSchema>;
export type LiveModerateInput = z.infer<typeof liveModerateSchema>;
export type LiveGuestDecisionInput = z.infer<typeof liveGuestDecisionSchema>;

/* ------------------------------ memberships ------------------------------- */

export const redeemPromoSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{4,32}$/, 'Enter a valid code'),
  })
  .strict();

const msTime = z.number().int().nonnegative().nullish();
const idList = z.array(z.string().max(200)).max(50).nullish();

/**
 * One RevenueCat webhook delivery. Only the fields Minglo reads are checked;
 * unknown fields and new event types are allowed through and ignored.
 */
export const revenueCatWebhookSchema = z.object({
  api_version: z.string().max(20).optional(),
  event: z
    .object({
      id: z.string().min(1).max(200),
      type: z.string().min(1).max(80),
      event_timestamp_ms: msTime,
      app_user_id: z.string().max(200).nullish(),
      original_app_user_id: z.string().max(200).nullish(),
      aliases: idList,
      product_id: z.string().max(200).nullish(),
      new_product_id: z.string().max(200).nullish(),
      entitlement_ids: idList,
      period_type: z.string().max(40).nullish(),
      purchased_at_ms: msTime,
      expiration_at_ms: msTime,
      grace_period_expiration_at_ms: msTime,
      environment: z.string().max(40).nullish(),
      store: z.string().max(40).nullish(),
      transaction_id: z.string().max(200).nullish(),
      original_transaction_id: z.string().max(200).nullish(),
      cancel_reason: z.string().max(60).nullish(),
      expiration_reason: z.string().max(60).nullish(),
      price: z.number().nullish(),
      currency: z.string().max(10).nullish(),
      transferred_from: idList,
      transferred_to: idList,
    })
    .passthrough(),
});

export type RedeemPromoInput = z.infer<typeof redeemPromoSchema>;
export type RevenueCatWebhook = z.infer<typeof revenueCatWebhookSchema>;
export type RevenueCatEvent = RevenueCatWebhook['event'];

/* ---------------------------- coins and gifts ----------------------------- */

const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,100}$/, 'Use 8 to 100 letters, digits, - or _');

export const sendGiftSchema = z
  .object({
    recipientId: z.string().uuid(),
    giftId: z.string().regex(/^[a-z0-9_]{2,40}$/),
    context: z.enum(['chat', 'live', 'profile']),
    contextId: z.string().uuid().optional(),
    idempotencyKey,
  })
  .strict()
  .refine((v) => v.context === 'profile' || v.contextId !== undefined, {
    message: 'contextId is required for chat and live gifts',
    path: ['contextId'],
  });

export const coinSpendSchema = z
  .object({ idempotencyKey, quantity: z.number().int().min(1).max(10).default(1) })
  .strict();

export const coinHistoryQuerySchema = z.object({
  kind: z.enum(['all', 'purchases', 'spending']).default('all'),
  cursor: z
    .string()
    .regex(/^\d{1,19}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const giftHistoryQuerySchema = z.object({
  direction: z.enum(['sent', 'received']).default('received'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type SendGiftInput = z.infer<typeof sendGiftSchema>;
export type CoinSpendInput = z.infer<typeof coinSpendSchema>;
export type CoinHistoryQuery = z.infer<typeof coinHistoryQuerySchema>;
export type GiftHistoryQuery = z.infer<typeof giftHistoryQuerySchema>;

/* ------------------------------ growth and ads ----------------------------- */

export const referralCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z2-9]{6,12}$/, 'That code is not valid'));

export const claimReferralSchema = z
  .object({ code: referralCodeSchema, source: z.enum(['link', 'qr', 'code']).default('code') })
  .strict();

export const notificationPreferencesSchema = z
  .object({
    messages: z.boolean(),
    matches: z.boolean(),
    calls: z.boolean(),
    gifts: z.boolean(),
    social: z.boolean(),
    live: z.boolean(),
    rewards: z.boolean(),
    marketing: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

/** Onboarding funnel events the API accepts; anything else is refused. */
export const ANALYTICS_EVENTS = [
  'app.opened',
  'onboarding.started',
  'onboarding.step_viewed',
  'onboarding.step_completed',
  'onboarding.completed',
  'signup.method_selected',
  'signup.completed',
  'profile.photo_added',
  'permission.location',
  'permission.notifications',
  'invite.opened',
  'referral.claimed',
] as const;

const analyticsValue = z.union([
  z.string().regex(/^[a-z0-9_.-]{1,40}$/),
  z.number().finite(),
  z.boolean(),
]);

export const analyticsBatchSchema = z
  .object({
    anonymousId: z.string().uuid(),
    platform: z.enum(['android', 'ios', 'web']).optional(),
    appVersion: z
      .string()
      .regex(/^[0-9A-Za-z.+-]{1,20}$/)
      .optional(),
    events: z
      .array(
        z
          .object({
            name: z.enum(ANALYTICS_EVENTS),
            occurredAt: z.string().datetime(),
            properties: z
              .record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,30}$/), analyticsValue)
              .refine((p) => Object.keys(p).length <= 8, { message: 'Too many properties' })
              .default({}),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

export const adsConsentSchema = z.object({ personalized: z.boolean() }).strict();

export type ClaimReferralInput = z.infer<typeof claimReferralSchema>;
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;
export type AnalyticsBatchInput = z.infer<typeof analyticsBatchSchema>;
export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];

/* ------------------------------ admin (Phase 13) ----------------------------- */

export const adminLoginSchema = z
  .object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200) })
  .strict();
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

export const adminMfaSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export type AdminMfaInput = z.infer<typeof adminMfaSchema>;

export const adminUserSearchSchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    status: z.enum(['active', 'pending_verification', 'suspended', 'banned', 'deleted']).optional(),
    cursor: z.string().max(100).optional(),
  })
  .strict();
export type AdminUserSearchInput = z.infer<typeof adminUserSearchSchema>;

export const adminSuspendSchema = z
  .object({
    kind: z.enum(['suspension', 'ban']),
    reasonCode: z.string().regex(/^[a-z_]{2,60}$/),
    days: z.number().int().min(1).max(365).optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((v) => v.kind === 'ban' || v.days !== undefined, { message: 'days', path: ['days'] });
export type AdminSuspendInput = z.infer<typeof adminSuspendSchema>;

export const adminReportDecisionSchema = z
  .object({ status: z.enum(['reviewing', 'actioned', 'dismissed']) })
  .strict();
export type AdminReportDecisionInput = z.infer<typeof adminReportDecisionSchema>;

export const adminFlagUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    allowedCountries: z
      .array(z.string().regex(/^[A-Z]{2}$/))
      .max(250)
      .optional(),
  })
  .strict()
  .refine((v) => v.enabled !== undefined || v.allowedCountries !== undefined, {
    message: 'empty',
  });
export type AdminFlagUpdateInput = z.infer<typeof adminFlagUpdateSchema>;

export const adminCreateSchema = z
  .object({
    email: z.string().trim().email().max(254),
    displayName: z.string().trim().min(2).max(60),
    role: z.enum([
      'super_admin',
      'administrator',
      'moderator',
      'support',
      'finance',
      'marketing',
      'analyst',
    ]),
  })
  .strict();
export type AdminCreateInput = z.infer<typeof adminCreateSchema>;

export const adminPasswordChangeSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(12).max(200) })
  .strict();
export type AdminPasswordChangeInput = z.infer<typeof adminPasswordChangeSchema>;

export const adminCoinAdjustSchema = z
  .object({
    userId: z.string().uuid(),
    delta: z
      .number()
      .int()
      .min(-1_000_000)
      .max(1_000_000)
      .refine((d) => d !== 0),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
export type AdminCoinAdjustInput = z.infer<typeof adminCoinAdjustSchema>;

export const adminContentDecisionSchema = z
  .object({ approved: z.boolean(), reason: z.string().trim().max(200).optional() })
  .strict();
export type AdminContentDecisionInput = z.infer<typeof adminContentDecisionSchema>;

export const adminLiveTerminateSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();
export type AdminLiveTerminateInput = z.infer<typeof adminLiveTerminateSchema>;

export const adminAnnouncementSchema = z
  .object({
    kind: z.enum(['feature', 'campaign']),
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(400),
    actionPath: z
      .string()
      .regex(/^\/[a-z0-9/_-]{1,80}$/)
      .optional(),
    actionLabel: z.string().trim().min(1).max(30).optional(),
    audience: z.enum(['all', 'free', 'paid', 'new']).default('all'),
    locale: z
      .string()
      .regex(/^[a-z]{2}$/)
      .optional(),
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/))
      .max(250)
      .default([]),
    priority: z.number().int().min(-100).max(100).default(0),
    days: z.number().int().min(1).max(365).optional(),
  })
  .strict()
  .refine((v) => (v.actionPath === undefined) === (v.actionLabel === undefined), {
    message: 'actionPath and actionLabel go together',
    path: ['actionLabel'],
  });
export type AdminAnnouncementInput = z.infer<typeof adminAnnouncementSchema>;

/* ---------------------------- experiments (Phase 14) ---------------------------- */

export const experimentCreateSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_.]{2,60}$/),
    description: z.string().trim().min(3).max(300),
    variants: z
      .array(
        z
          .object({
            key: z.string().regex(/^[a-z0-9_]{1,40}$/),
            weight: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .min(2)
      .max(6)
      .refine((v) => new Set(v.map((x) => x.key)).size === v.length, { message: 'duplicate' })
      .refine((v) => v.some((x) => x.weight > 0), { message: 'weights' }),
    traffic: z.number().int().min(0).max(100).default(100),
  })
  .strict();
export type ExperimentCreateInput = z.infer<typeof experimentCreateSchema>;
