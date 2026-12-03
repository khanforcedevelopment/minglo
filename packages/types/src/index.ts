/**
 * Shared Minglo domain and API types.
 * These types describe the wire contract between apps. Keep them free of runtime dependencies.
 */

export type ServiceName = 'api' | 'realtime' | 'worker' | 'admin' | 'landing' | 'mobile';

export type AppEnvironment = 'development' | 'test' | 'staging' | 'production';

export type DependencyStatus = 'up' | 'down' | 'degraded' | 'not_configured';

export interface HealthResponse {
  status: 'ok';
  service: ServiceName;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface ReadinessResponse {
  status: 'ready' | 'not_ready';
  service: ServiceName;
  checks: Record<string, { status: DependencyStatus; latencyMs?: number; error?: string }>;
  timestamp: string;
}

export interface VersionResponse {
  service: ServiceName;
  version: string;
  commit: string | null;
  environment: AppEnvironment;
  /** Minimum mobile app version the backend still supports (forced-update gate). */
  minimumSupportedAppVersion: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

/** Cursor-based pagination envelope. Never use OFFSET pagination for large tables. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export type Gender = 'woman' | 'man' | 'non_binary' | 'other' | 'prefer_not_to_say';

export type InterestedIn = 'women' | 'men' | 'everyone';

export type RelationshipGoal =
  'long_term' | 'short_term' | 'friendship' | 'figuring_out' | 'networking';

export type MembershipTier = 'free' | 'plus' | 'gold' | 'vip';

export type AccountStatus = 'pending_verification' | 'active' | 'suspended' | 'banned' | 'deleted';

export type SupportedLocale = 'en' | 'ar' | 'ur' | 'es' | 'fr' | 'pt';

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
  /** ISO country codes where the feature is allowed; empty = all regions allowed. */
  allowedCountries: string[];
}

export interface PublicAppConfig {
  appName: string;
  tagline: string;
  maintenanceMode: boolean;
  minimumSupportedAppVersion: string;
  features: Record<string, boolean>;
}

/* ----------------------------- Authentication ---------------------------- */

export type OtpChannel = 'email' | 'sms';

export type OtpPurpose =
  | 'register'
  | 'login'
  | 'step_up'
  | 'password_reset'
  | 'verify_email'
  | 'verify_phone'
  | 'account_deletion';

export interface OtpChallengeInfo {
  challengeId: string;
  purpose: OtpPurpose;
  channel: OtpChannel;
  /** Masked destination, e.g. j•••@gmail.com or +92•••••4567. */
  destination: string;
  expiresAt: string;
  resendAvailableAt: string;
  /** Development only (APP_ENV=development and OTP_DEV_ECHO=true). Never present in staging/production. */
  devCode?: string;
}

export interface AuthTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  sessionId: string;
}

export interface AuthUser {
  id: string;
  status: AccountStatus;
  displayName: string | null;
  email: string | null;
  phone: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnabled: boolean;
  hasPassword: boolean;
  linkedProviders: Array<'google' | 'apple'>;
  /** Set while an account deletion is scheduled (grace period). */
  deletionScheduledFor: string | null;
}

export type AuthResult =
  | { status: 'authenticated'; tokens: AuthTokens; user: AuthUser }
  | {
      status: 'challenge_required';
      reason: 'verify_contact' | 'suspicious_login' | 'otp_login';
      challenge: OtpChallengeInfo;
    }
  | { status: 'mfa_required'; mfaToken: string; expiresAt: string }
  | {
      status: 'registration_required';
      socialToken: string;
      email: string | null;
      expiresAt: string;
    };

export interface SessionInfo {
  id: string;
  current: boolean;
  authMethod: string;
  platform: string | null;
  deviceModel: string | null;
  country: string | null;
  createdAt: string;
  lastUsedAt: string;
}

export interface TotpSetupResponse {
  secret: string;
  otpauthUrl: string;
}

export interface RecoveryCodesResponse {
  recoveryCodes: string[];
}

/** Access-token claims. `sid` lets services check session revocation cheaply. */
export interface AccessTokenClaims {
  sub: string;
  sid: string;
  typ: 'access';
  amr: string[];
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}
