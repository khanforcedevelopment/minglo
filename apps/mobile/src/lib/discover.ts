import { useAppConfig } from './api';
import { useSession } from '@/stores/session';

export const DISCOVER_KEY = ['discover'] as const;

/** Real Minglo Discover needs a signed-in user and the `discover.enabled` flag. */
export function useDiscoverEnabled(): boolean {
  const config = useAppConfig();
  const signedIn = useSession((s) => s.status === 'signedIn');
  return signedIn && config.data?.features['discover.enabled'] === true;
}
