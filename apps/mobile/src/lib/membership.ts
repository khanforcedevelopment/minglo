import type { Membership } from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/stores/session';
import { api } from './api';

export const MEMBERSHIP_KEY = ['billing', 'membership'] as const;

/** The membership the server verified. The app never decides this on its own. */
export function useMembership() {
  const signedIn = useSession((s) => s.status === 'signedIn');
  return useQuery<Membership>({
    queryKey: MEMBERSHIP_KEY,
    queryFn: api.billing.membership,
    enabled: signedIn,
    staleTime: 60_000,
  });
}
