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
  | 'long_term'
  | 'short_term'
  | 'friendship'
  | 'figuring_out'
  | 'networking';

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
