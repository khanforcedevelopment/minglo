import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { hmacHex, open, seal, sha256Hex } from '@minglo/security/node';
import { API_ENV } from '../infra/tokens';

/** Centralises keyed hashing and sealing so no service handles raw keys. */
@Injectable()
export class AuthCrypto {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  /** Keyed hash for low-entropy identifiers (IP, phone, email, install id). */
  identifierHash(kind: string, value: string): string {
    return hmacHex(this.env.AUTH_HASH_PEPPER, `${kind}:${value.trim().toLowerCase()}`);
  }

  ipHash(ip: string): string {
    return this.identifierHash('ip', ip);
  }

  /** OTP codes are bound to their challenge so a code can never be replayed elsewhere. */
  otpHash(challengeId: string, code: string): string {
    return hmacHex(this.env.AUTH_HASH_PEPPER, `otp:${challengeId}:${code}`);
  }

  recoveryCodeHash(userId: string, normalizedCode: string): string {
    return hmacHex(this.env.AUTH_HASH_PEPPER, `recovery:${userId}:${normalizedCode}`);
  }

  /** High-entropy tokens (refresh tokens) only need a plain SHA-256. */
  tokenHash(token: string): string {
    return sha256Hex(token);
  }

  seal(value: string, associatedData: string): string {
    return seal(value, this.env.DATA_SEALING_KEY, associatedData);
  }

  open(sealed: string, associatedData: string): string {
    return open(sealed, this.env.DATA_SEALING_KEY, associatedData);
  }
}
