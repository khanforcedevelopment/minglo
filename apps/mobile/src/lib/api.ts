import { createApiClient } from '@minglo/api-client';
import { useQuery } from '@tanstack/react-query';
import { env } from './env';

export const api = createApiClient({ baseUrl: env.apiUrl, timeoutMs: 10_000 });

export function useApiHealth() {
  return useQuery({
    queryKey: ['api', 'health'],
    queryFn: api.health,
    retry: 1,
    staleTime: 30_000,
  });
}

export function useAppConfig() {
  return useQuery({
    queryKey: ['api', 'app-config'],
    queryFn: api.appConfig,
    retry: 1,
    staleTime: 60_000,
  });
}
