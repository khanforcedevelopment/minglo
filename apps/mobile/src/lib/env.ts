import type { AppEnvironment } from '@minglo/types';

const appEnv = (process.env.EXPO_PUBLIC_APP_ENV ?? 'development') as AppEnvironment;

export const env = {
  appEnv,
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000',
  legalBaseUrl: process.env.EXPO_PUBLIC_LEGAL_BASE_URL ?? 'http://localhost:3002',
  realtimeUrl: process.env.EXPO_PUBLIC_REALTIME_URL ?? 'ws://localhost:4100',
  /**
   * Development preview lets designers walk through auth screens before the
   * Phase 2 backend exists. It is never enabled outside development builds.
   */
  devPreview: appEnv === 'development',
} as const;
