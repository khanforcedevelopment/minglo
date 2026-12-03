import type { RealtimeEnv } from '@minglo/config';
import { importSPKI, jwtVerify } from 'jose';

export interface SocketPrincipal {
  userId: string;
  sessionId: string;
  /** Access-token expiry (epoch seconds); the socket must re-auth before this. */
  exp: number;
}

export interface RevocationStore {
  mget(...keys: string[]): Promise<Array<string | null>>;
}

export interface SocketAuthenticator {
  verify(token: string): Promise<SocketPrincipal | null>;
  /** Returns the session ids (from the given principals) that have been revoked. */
  revoked(principals: SocketPrincipal[]): Promise<Set<string>>;
}

/**
 * Verifies API-issued access tokens with the shared Ed25519 public key and
 * honours the same Redis revocation markers the API writes.
 */
export function createAuthenticator(
  env: Pick<RealtimeEnv, 'AUTH_JWT_PUBLIC_KEY' | 'AUTH_ISSUER' | 'AUTH_AUDIENCE'>,
  store: RevocationStore,
): SocketAuthenticator {
  const key = importSPKI(env.AUTH_JWT_PUBLIC_KEY, 'EdDSA');
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, await key, {
          issuer: env.AUTH_ISSUER,
          audience: env.AUTH_AUDIENCE,
          algorithms: ['EdDSA'],
          clockTolerance: 5,
        });
        if (
          payload.typ !== 'access' ||
          typeof payload.sid !== 'string' ||
          !payload.sub ||
          !payload.exp
        ) {
          return null;
        }
        const principal = { userId: payload.sub, sessionId: payload.sid, exp: payload.exp };
        const revoked = await this.revoked([principal]);
        return revoked.has(principal.sessionId) ? null : principal;
      } catch {
        return null;
      }
    },
    async revoked(principals) {
      const out = new Set<string>();
      // Chunked MGET keeps each Redis round trip bounded on busy instances.
      for (let i = 0; i < principals.length; i += 500) {
        const chunk = principals.slice(i, i + 500);
        const keys = chunk.flatMap((p) => [
          `auth:revoked:sid:${p.sessionId}`,
          `auth:blocked:user:${p.userId}`,
        ]);
        const values = await store.mget(...keys);
        chunk.forEach((p, idx) => {
          if (values[idx * 2] !== null || values[idx * 2 + 1] !== null) out.add(p.sessionId);
        });
      }
      return out;
    },
  };
}
