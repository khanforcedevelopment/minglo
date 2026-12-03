import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import type { AccessTokenClaims } from '@minglo/types';
import { SignJWT, importPKCS8, importSPKI, jwtVerify } from 'jose';

type JoseKey = Awaited<ReturnType<typeof importPKCS8>>;
import { Errors } from '../common/app-error';
import { API_ENV } from '../infra/tokens';

type PurposeTokenType = 'mfa' | 'social';

/**
 * Issues and verifies EdDSA (Ed25519) JWTs. The public key is shared with the
 * realtime gateway so it can authenticate sockets without calling the API.
 */
@Injectable()
export class TokenService {
  private keys?: Promise<{ privateKey: JoseKey; publicKey: JoseKey }>;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  private loadKeys() {
    this.keys ??= (async () => ({
      privateKey: await importPKCS8(this.env.AUTH_JWT_PRIVATE_KEY, 'EdDSA'),
      publicKey: await importSPKI(this.env.AUTH_JWT_PUBLIC_KEY, 'EdDSA'),
    }))();
    return this.keys;
  }

  async signAccessToken(input: { userId: string; sessionId: string; amr: string[] }) {
    const { privateKey } = await this.loadKeys();
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.env.ACCESS_TOKEN_TTL_SECONDS;
    const token = await new SignJWT({ sid: input.sessionId, typ: 'access', amr: input.amr })
      .setProtectedHeader({ alg: 'EdDSA', kid: this.env.AUTH_JWT_KEY_ID, typ: 'JWT' })
      .setSubject(input.userId)
      .setIssuer(this.env.AUTH_ISSUER)
      .setAudience(this.env.AUTH_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(privateKey);
    return { token, expiresAt: new Date(exp * 1000) };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    const { publicKey } = await this.loadKeys();
    try {
      const { payload } = await jwtVerify(token, publicKey, {
        issuer: this.env.AUTH_ISSUER,
        audience: this.env.AUTH_AUDIENCE,
        algorithms: ['EdDSA'],
        clockTolerance: 5,
      });
      if (payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub) {
        throw new Error('wrong token type');
      }
      return payload as unknown as AccessTokenClaims;
    } catch {
      throw Errors.unauthorized();
    }
  }

  /** Short-lived single-purpose tokens (MFA step, social sign-up completion). */
  async signPurposeToken(
    typ: PurposeTokenType,
    subject: string,
    claims: Record<string, unknown>,
    ttlSeconds: number,
  ) {
    const { privateKey } = await this.loadKeys();
    const now = Math.floor(Date.now() / 1000);
    const exp = now + ttlSeconds;
    const token = await new SignJWT({ ...claims, typ })
      .setProtectedHeader({ alg: 'EdDSA', kid: this.env.AUTH_JWT_KEY_ID })
      .setSubject(subject)
      .setIssuer(this.env.AUTH_ISSUER)
      .setAudience(`${this.env.AUTH_AUDIENCE}:${typ}`)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .setJti(crypto.randomUUID())
      .sign(privateKey);
    return { token, expiresAt: new Date(exp * 1000) };
  }

  async verifyPurposeToken(typ: PurposeTokenType, token: string) {
    const { publicKey } = await this.loadKeys();
    try {
      const { payload } = await jwtVerify(token, publicKey, {
        issuer: this.env.AUTH_ISSUER,
        audience: `${this.env.AUTH_AUDIENCE}:${typ}`,
        algorithms: ['EdDSA'],
      });
      if (payload.typ !== typ || !payload.sub || !payload.jti) throw new Error('wrong type');
      return payload as Record<string, unknown> & { sub: string; jti: string; exp: number };
    } catch {
      throw Errors.unauthorized('This step has expired. Please start again.');
    }
  }
}
