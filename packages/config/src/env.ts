import { z } from 'zod';

const appEnv = z.enum(['development', 'test', 'staging', 'production']).default('development');
const port = z.coerce.number().int().min(1).max(65535);
const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const common = {
  APP_ENV: appEnv,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_VERSION: z.string().default('0.1.0'),
  GIT_COMMIT: z.string().optional(),
};

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

/** PEM values are often stored with literal "\n" in env files; normalise them. */
const pem = z
  .string()
  .min(1)
  .transform((v) => v.replace(/\\n/g, '\n'));

/**
 * Authentication settings. Generate local values with `pnpm setup:dev-secrets`.
 * Staging/production values come from the secret manager, never from git.
 */
const authEnv = {
  AUTH_JWT_PRIVATE_KEY: pem.refine((v) => v.includes('PRIVATE KEY'), 'Must be a PEM private key'),
  AUTH_JWT_PUBLIC_KEY: pem.refine((v) => v.includes('PUBLIC KEY'), 'Must be a PEM public key'),
  AUTH_JWT_KEY_ID: z.string().min(1).default('minglo-dev-1'),
  AUTH_ISSUER: z.string().default('minglo-api'),
  AUTH_AUDIENCE: z.string().default('minglo-app'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** HMAC key for hashing identifiers (IPs, install ids, contacts, OTP codes). */
  AUTH_HASH_PEPPER: z.string().min(32, 'Use at least 32 characters'),
  /** base64 32-byte key for AES-256-GCM sealing (TOTP secrets, OTP delivery payloads). */
  DATA_SEALING_KEY: z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'Must be 32 bytes, base64 encoded'),
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
  OTP_RESEND_SECONDS: z.coerce.number().int().min(15).max(600).default(60),
  OTP_MAX_SENDS: z.coerce.number().int().min(1).max(10).default(5),
  /** Development convenience: return the OTP in the API response. Ignored outside development. */
  OTP_DEV_ECHO: bool,
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(50).default(10),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  MAX_ACCOUNTS_PER_DEVICE: z.coerce.number().int().min(1).max(20).default(2),
  ACCOUNT_DELETION_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(30),
  GOOGLE_OAUTH_CLIENT_IDS: csv,
  APPLE_CLIENT_IDS: csv,
  CAPTCHA_PROVIDER: z.enum(['none', 'turnstile', 'hcaptcha']).default('none'),
  CAPTCHA_SECRET: z.string().optional(),
  /** Header set by the edge/CDN with the client country (e.g. cf-ipcountry). Empty = unknown. */
  TRUSTED_COUNTRY_HEADER: z.string().default(''),
};

/**
 * Media storage. `local` keeps files on disk and serves them through signed API
 * URLs (development/test only); `s3` works with any S3-compatible bucket
 * (AWS S3, Cloudflare R2, Supabase Storage, MinIO). Buckets must stay private.
 */
const storageEnv = {
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.data/storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,
};

export const apiEnvSchema = z.object({
  ...common,
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: port.default(4000),
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.string().url(),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  MIN_SUPPORTED_APP_VERSION: z.string().default('0.1.0'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(15000),
  ENABLE_API_DOCS: bool,
  /** Public base URL of this API, used to build signed media URLs for the local driver. */
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  /** Base URL for profile share links (landing site page that opens the app). */
  SHARE_LINK_BASE_URL: z.string().url().default('http://localhost:3002/open'),
  MEDIA_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  /** Managed RTC provider for calls; `none` keeps calling unavailable. */
  RTC_PROVIDER: z.enum(['none', 'agora']).default('none'),
  AGORA_APP_ID: z
    .string()
    .regex(/^[0-9a-f]{32}$/i, 'AGORA_APP_ID must be 32 hex characters')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Server-side only. Used to sign short-lived RTC tokens; never sent to apps. */
  AGORA_APP_CERTIFICATE: z
    .string()
    .regex(/^[0-9a-f]{32}$/i, 'AGORA_APP_CERTIFICATE must be 32 hex characters')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  RTC_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  /**
   * Memberships (RevenueCat). The webhook is refused unless at least one of the
   * two webhook secrets is set. All three values are server-side only.
   */
  REVENUECAT_WEBHOOK_AUTH: z
    .string()
    .min(16)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  REVENUECAT_WEBHOOK_SIGNING_SECRET: z
    .string()
    .min(16)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Secret REST API key, used to re-check a subscriber after a purchase or restore. */
  REVENUECAT_SECRET_API_KEY: z
    .string()
    .min(8)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  REVENUECAT_API_URL: z.string().url().default('https://api.revenuecat.com'),
  /** Google's public keys for AdMob rewarded-ad server-side verification. */
  ADMOB_SSV_KEYS_URL: z
    .string()
    .url()
    .default('https://gstatic.com/admob/reward/verifier-keys.json'),
  ...authEnv,
  ...storageEnv,
});

export const realtimeEnvSchema = z.object({
  ...common,
  AUTH_JWT_PUBLIC_KEY: authEnv.AUTH_JWT_PUBLIC_KEY,
  AUTH_ISSUER: authEnv.AUTH_ISSUER,
  AUTH_AUDIENCE: authEnv.AUTH_AUDIENCE,
  REALTIME_HOST: z.string().default('0.0.0.0'),
  REALTIME_PORT: port.default(4100),
  REDIS_URL: z.string().url(),
  REALTIME_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(10000),
  REALTIME_HEARTBEAT_MS: z.coerce.number().int().min(5000).default(25000),
});

export const workerEnvSchema = z.object({
  ...common,
  WORKER_HEALTH_PORT: port.default(4200),
  REDIS_URL: z.string().url(),
  DATABASE_URL: z.string().url(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  DATA_SEALING_KEY: authEnv.DATA_SEALING_KEY,
  /** console (development only), resend, smtp-disabled. */
  EMAIL_PROVIDER: z.enum(['console', 'resend']).default('console'),
  EMAIL_FROM: z.string().default('Minglo <no-reply@minglo.example>'),
  RESEND_API_KEY: z.string().optional(),
  SMS_PROVIDER: z.enum(['console', 'twilio']).default('console'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),
  /**
   * Photo/video moderation. `manual` leaves new media pending for a human
   * reviewer; `dev_auto_approve` approves automatically and only runs in development/test.
   */
  MODERATION_PROVIDER: z.enum(['manual', 'dev_auto_approve']).default('manual'),
  /**
   * Push notifications. `log` records that a push would be sent (no content,
   * development only); `expo` sends through the Expo push service.
   */
  PUSH_PROVIDER: z.enum(['log', 'expo']).default('log'),
  EXPO_ACCESS_TOKEN: z.string().optional(),
  ...storageEnv,
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type RealtimeEnv = z.infer<typeof realtimeEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates environment variables. Error messages list variable names and
 * problems only — never the values, which may be secrets.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  // An empty value (`KEY=` copied from .env.example) means "not set", so
  // optional settings stay unset and defaults apply.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}
