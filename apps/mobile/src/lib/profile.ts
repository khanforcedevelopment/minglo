import type { MyProfile } from '@minglo/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export const MY_PROFILE_KEY = ['profile', 'me'] as const;

export function useMyProfile() {
  return useQuery({
    queryKey: MY_PROFILE_KEY,
    queryFn: () => api.profiles.me(),
    staleTime: 30_000,
  });
}

export function useProfileOptions() {
  return useQuery({
    queryKey: ['profile', 'options'],
    queryFn: () => api.profiles.options(),
    staleTime: 60 * 60_000,
  });
}

/** Returns a setter that writes a fresh profile into the cache. */
export function useSetMyProfile() {
  const qc = useQueryClient();
  return (profile: MyProfile) => qc.setQueryData(MY_PROFILE_KEY, profile);
}

export function useInvalidateProfile() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: MY_PROFILE_KEY });
}
