import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';
import { sha256Hex } from '@minglo/security/node';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Errors } from '../common/app-error';
import { API_ENV, LOGGER } from '../infra/tokens';

export interface VerifiedIdentity {
  provider: 'google' | 'apple';
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

const GOOGLE_JWKS = new URL('https://www.googleapis.com/oauth2/v3/certs');
const APPLE_JWKS = new URL('https://appleid.apple.com/auth/keys');

type KeySet = Parameters<typeof jwtVerify>[1];

/**
 * Verifies Google and Apple ID tokens locally against the providers' published
 * signing keys (JWKS, cached by jose). No provider secret is needed for this.
 */
@Injectable()
export class SocialAuthService {
  private google: KeySet = createRemoteJWKSet(GOOGLE_JWKS, {
    cooldownDuration: 60_000,
    timeoutDuration: 5000,
  });
  private apple: KeySet = createRemoteJWKSet(APPLE_JWKS, {
    cooldownDuration: 60_000,
    timeoutDuration: 5000,
  });

  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Test hook: swap the key sets for local ones. */
  useKeySets(keys: { google?: KeySet; apple?: KeySet }) {
    if (keys.google) this.google = keys.google;
    if (keys.apple) this.apple = keys.apple;
  }

  async verifyGoogle(idToken: string): Promise<VerifiedIdentity> {
    if (this.env.GOOGLE_OAUTH_CLIENT_IDS.length === 0) throw Errors.notConfigured('Google sign-in');
    try {
      const { payload } = await jwtVerify(idToken, this.google, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: this.env.GOOGLE_OAUTH_CLIENT_IDS,
      });
      if (!payload.sub) throw new Error('missing sub');
      return {
        provider: 'google',
        subject: payload.sub,
        email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
        emailVerified: payload.email_verified === true,
      };
    } catch (err) {
      this.logger.info({ reason: (err as Error).name }, 'google token rejected');
      throw Errors.unauthorized('Google sign-in failed. Please try again.');
    }
  }

  async verifyApple(identityToken: string, rawNonce: string): Promise<VerifiedIdentity> {
    if (this.env.APPLE_CLIENT_IDS.length === 0) throw Errors.notConfigured('Sign in with Apple');
    try {
      const { payload } = await jwtVerify(identityToken, this.apple, {
        issuer: 'https://appleid.apple.com',
        audience: this.env.APPLE_CLIENT_IDS,
      });
      // The app sends SHA-256(rawNonce) to Apple; Apple echoes it in the token.
      if (payload.nonce !== sha256Hex(rawNonce)) throw new Error('nonce mismatch');
      if (!payload.sub) throw new Error('missing sub');
      const verified = payload.email_verified === true || payload.email_verified === 'true';
      return {
        provider: 'apple',
        subject: payload.sub,
        email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
        emailVerified: verified,
      };
    } catch (err) {
      this.logger.info({ reason: (err as Error).name }, 'apple token rejected');
      throw Errors.unauthorized('Sign in with Apple failed. Please try again.');
    }
  }
}
