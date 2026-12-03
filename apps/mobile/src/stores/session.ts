import { ApiClientError } from '@minglo/api-client';
import type { AuthResult, AuthTokens, AuthUser } from '@minglo/types';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

const REFRESH_KEY = 'minglo.refreshToken';

type SessionStatus = 'unknown' | 'signedOut' | 'signedIn';

interface SessionState {
  status: SessionStatus;
  user: AuthUser | null;
  /** Kept in memory only; the refresh token lives in the OS keystore. */
  accessToken: string | null;
  setUser: (user: AuthUser) => void;
  clear: () => void;
}

export const useSession = create<SessionState>()((set) => ({
  status: 'unknown',
  user: null,
  accessToken: null,
  setUser: (user) => set({ user }),
  clear: () => set({ status: 'signedOut', user: null, accessToken: null }),
}));

async function saveRefreshToken(token: string | null) {
  try {
    if (token) await SecureStore.setItemAsync(REFRESH_KEY, token);
    else await SecureStore.deleteItemAsync(REFRESH_KEY);
  } catch {
    // If the keystore is unavailable the user simply signs in again next launch.
  }
}

export async function applyTokens(tokens: AuthTokens, user: AuthUser) {
  await saveRefreshToken(tokens.refreshToken);
  useSession.setState({ status: 'signedIn', user, accessToken: tokens.accessToken });
}

export async function signOutLocally() {
  await saveRefreshToken(null);
  useSession.getState().clear();
}

type RefreshFn = (refreshToken: string) => Promise<AuthResult>;
let refreshImpl: RefreshFn | null = null;
let inFlight: Promise<string | null> | null = null;

/** Wired by lib/api.ts to avoid a circular import. */
export function configureRefresh(fn: RefreshFn) {
  refreshImpl = fn;
}

/**
 * Rotates the refresh token. Single-flight: concurrent 401s share one refresh,
 * which matters because the server treats a reused refresh token as theft.
 */
export function refreshSession(): Promise<string | null> {
  inFlight ??= (async () => {
    try {
      const stored = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
      if (!stored || !refreshImpl) {
        await signOutLocally();
        return null;
      }
      const result = await refreshImpl(stored);
      if (result.status !== 'authenticated') throw new Error('unexpected refresh result');
      await applyTokens(result.tokens, result.user);
      return result.tokens.accessToken;
    } catch (err) {
      // Network failures keep the stored token so the next attempt can succeed.
      if (err instanceof ApiClientError && err.isNetworkError) {
        if (useSession.getState().status === 'unknown')
          useSession.setState({ status: 'signedOut' });
        return null;
      }
      await signOutLocally();
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
