import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';
import type { Redis } from 'ioredis';
import { Errors } from '../common/app-error';
import { API_ENV, LOGGER, REDIS } from '../infra/tokens';

/**
 * Abuse controls backed by Redis so limits hold across API instances:
 * sliding counters, login lockouts, and risk-based CAPTCHA challenges.
 */
@Injectable()
export class RiskService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Increments a fixed-window counter and returns the new count. */
  async hit(key: string, windowSeconds: number): Promise<number> {
    const full = `auth:rl:${key}`;
    const results = await this.redis.multi().incr(full).expire(full, windowSeconds, 'NX').exec();
    return Number(results?.[0]?.[1] ?? 0);
  }

  async count(key: string): Promise<number> {
    return Number((await this.redis.get(`auth:rl:${key}`)) ?? 0);
  }

  /** Throws 429 once `limit` hits happen inside the window. */
  async enforce(key: string, limit: number, windowSeconds: number, code = 'RATE_LIMITED') {
    const n = await this.hit(key, windowSeconds);
    if (n > limit) {
      const ttl = await this.redis.ttl(`auth:rl:${key}`);
      throw Errors.tooMany(code, 'Too many attempts. Please wait and try again.', Math.max(ttl, 1));
    }
    return n;
  }

  /* ------------------------------ login lockout ----------------------------- */

  async assertNotLocked(identifierHash: string): Promise<void> {
    const ttl = await this.redis.ttl(`auth:lock:${identifierHash}`);
    if (ttl > 0) {
      throw Errors.tooMany(
        'ACCOUNT_TEMPORARILY_LOCKED',
        'Too many failed attempts. Please try again later or reset your password.',
        ttl,
      );
    }
  }

  /** Records a failed login; returns true when this failure triggered a lockout. */
  async recordLoginFailure(identifierHash: string): Promise<boolean> {
    const windowSeconds = this.env.LOGIN_LOCKOUT_MINUTES * 60;
    const failures = await this.hit(`loginfail:${identifierHash}`, windowSeconds);
    if (failures >= this.env.LOGIN_MAX_FAILURES) {
      await this.redis.set(`auth:lock:${identifierHash}`, '1', 'EX', windowSeconds);
      await this.redis.del(`auth:rl:loginfail:${identifierHash}`);
      return true;
    }
    return false;
  }

  async recentLoginFailures(identifierHash: string): Promise<number> {
    return this.count(`loginfail:${identifierHash}`);
  }

  async clearLoginFailures(identifierHash: string): Promise<void> {
    await this.redis.del(`auth:rl:loginfail:${identifierHash}`);
  }

  /* --------------------------------- CAPTCHA -------------------------------- */

  /**
   * Risk-based challenge. Low risk passes. Elevated risk requires a CAPTCHA
   * token when a provider is configured; without a provider, very high risk is
   * refused (we never pretend a challenge was solved).
   */
  async requireHumanIfRisky(riskScore: number, captchaToken: string | undefined, ip: string) {
    if (riskScore < 50) return;
    if (this.env.CAPTCHA_PROVIDER === 'none' || !this.env.CAPTCHA_SECRET) {
      if (riskScore >= 80) {
        throw Errors.tooMany(
          'TEMPORARILY_BLOCKED',
          'We could not complete this request right now. Please try again later.',
          3600,
        );
      }
      return;
    }
    if (!captchaToken) {
      throw Errors.forbidden('CAPTCHA_REQUIRED', 'Please complete the verification challenge.', {
        provider: this.env.CAPTCHA_PROVIDER,
      });
    }
    if (!(await this.verifyCaptcha(captchaToken, ip))) {
      throw Errors.forbidden('CAPTCHA_FAILED', 'Verification failed. Please try again.');
    }
  }

  private async verifyCaptcha(token: string, ip: string): Promise<boolean> {
    const url =
      this.env.CAPTCHA_PROVIDER === 'turnstile'
        ? 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
        : 'https://api.hcaptcha.com/siteverify';
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: this.env.CAPTCHA_SECRET ?? '',
          response: token,
          remoteip: ip,
        }),
        signal: AbortSignal.timeout(5000),
      });
      const body = (await res.json()) as { success?: boolean };
      return body.success === true;
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'captcha verification unavailable');
      return false;
    }
  }
}
