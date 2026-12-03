import 'server-only';
import { createApiClient } from '@minglo/api-client';
import type { HealthResponse, PublicAppConfig, ReadinessResponse } from '@minglo/types';

const client = createApiClient({
  baseUrl: process.env.ADMIN_API_URL ?? 'http://localhost:4000',
  timeoutMs: 3_000,
});

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function safe<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export const adminApi = {
  health: () => safe<HealthResponse>(client.health),
  ready: () => safe<ReadinessResponse>(client.ready),
  appConfig: () => safe<PublicAppConfig>(client.appConfig),
  serviceHealth: async (url: string) =>
    safe<HealthResponse>(async () => {
      const res = await fetch(`${url}/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as HealthResponse;
    }),
};
