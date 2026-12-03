import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool, withTransaction } from '@minglo/database';
import { isDisposableEmail, normalizeEmail } from '@minglo/security';
import type { AuthResult, AuthUser, OtpChannel } from '@minglo/types';
import type {
  AppleLoginRequest,
  DeviceInfo,
  EmailLoginRequest,
  ForgotPasswordRequest,
  GoogleLoginRequest,
  MfaVerifyRequest,
  OtpVerifyRequest,
  PhoneLoginRequest,
  RegisterEmailRequest,
  RegisterPhoneRequest,
  RegistrationProfileInput,
  ResetPasswordRequest,
  SocialCompleteRequest,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { AppError, Errors } from '../common/app-error';
import type { RequestContext } from '../common/request-context';
import { API_ENV, PG_POOL, REDIS } from '../infra/tokens';
import { AccountService, type UserRecord } from './account.service';
import { AuthCrypto } from './auth-crypto.service';
import { AuthEventsService } from './auth-events.service';
import { insertOutboxEvent } from './db';
import { MfaService } from './mfa.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { RiskService } from './risk.service';
import { type AuthMethod, type SessionContext, SessionService } from './session.service';
import { SocialAuthService, type VerifiedIdentity } from './social.service';
import { TokenService } from './token.service';

const MFA_TOKEN_TTL_SECONDS = 300;
const SOCIAL_TOKEN_TTL_SECONDS = 900;
const RECENT_AUTH_SECONDS = 15 * 60;

/** Orchestrates every sign-up, sign-in and recovery flow. */
@Injectable()
export class AuthService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly crypto: AuthCrypto,
    private readonly passwords: PasswordService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly accounts: AccountService,
    private readonly risk: RiskService,
    private readonly mfa: MfaService,
    private readonly social: SocialAuthService,
    private readonly events: AuthEventsService,
    private readonly tokenService: TokenService,
  ) {}

  sessionContext(ctx: RequestContext): SessionContext {
    return { ipHash: this.crypto.ipHash(ctx.ip), country: ctx.country };
  }

  /* --------------------------------- sign-up --------------------------------- */

  /** Registration abuse controls: device account cap, IP velocity and risk-based CAPTCHA. */
  private async assertRegistrationAllowed(
    device: DeviceInfo,
    captchaToken: string | undefined,
    ctx: RequestContext,
  ) {
    const ipHash = this.crypto.ipHash(ctx.ip);
    const accountsOnDevice = await this.sessions.accountsOnInstallation(device.installationId);
    if (accountsOnDevice >= this.env.MAX_ACCOUNTS_PER_DEVICE) {
      await this.events.record({
        type: 'registration_blocked',
        ipHash,
        detail: { reason: 'device_limit' },
      });
      throw Errors.forbidden(
        'DEVICE_ACCOUNT_LIMIT',
        'Too many accounts have been created on this device. Sign in to an existing account instead.',
      );
    }
    const recentFromIp = await this.risk.hit(`reg:ip:${ipHash}`, 3600);
    const riskScore =
      recentFromIp > 10 ? 90 : recentFromIp > 3 ? 60 : accountsOnDevice > 0 ? 30 : 0;
    try {
      await this.risk.requireHumanIfRisky(riskScore, captchaToken, ctx.ip);
    } catch (err) {
      await this.events.record({
        type: 'registration_blocked',
        ipHash,
        riskScore,
        detail: { reason: 'risk' },
      });
      throw err;
    }
    return riskScore;
  }

  async registerEmail(input: RegisterEmailRequest, ctx: RequestContext): Promise<AuthResult> {
    if (isDisposableEmail(input.email)) {
      throw new AppError(422, 'DISPOSABLE_EMAIL', 'Please use a permanent email address.');
    }
    const riskScore = await this.assertRegistrationAllowed(input.device, input.captchaToken, ctx);
    const existing = await this.accounts.releaseStalePending(
      await this.accounts.findByEmail(input.email),
    );
    if (existing && existing.status !== 'pending_verification') {
      throw Errors.conflict(
        'ACCOUNT_EXISTS',
        'An account with this email already exists. Please sign in.',
      );
    }
    const passwordHash = await this.passwords.hash(input.password);
    return this.createPendingAccount(
      {
        email: input.email,
        passwordHash,
        profile: input,
        device: input.device,
        replaceUserId: existing?.id,
        riskScore,
      },
      'email',
      input.email,
      ctx,
    );
  }

  async registerPhone(input: RegisterPhoneRequest, ctx: RequestContext): Promise<AuthResult> {
    const riskScore = await this.assertRegistrationAllowed(input.device, input.captchaToken, ctx);
    const existing = await this.accounts.releaseStalePending(
      await this.accounts.findByPhone(input.phone),
    );
    if (existing && existing.status !== 'pending_verification') {
      throw Errors.conflict(
        'ACCOUNT_EXISTS',
        'An account with this phone number already exists. Please sign in.',
      );
    }
    return this.createPendingAccount(
      {
        phone: input.phone,
        profile: input,
        device: input.device,
        replaceUserId: existing?.id,
        riskScore,
      },
      'sms',
      input.phone,
      ctx,
    );
  }

  /**
   * Creates the account as pending and sends a verification code. An earlier
   * unverified sign-up for the same contact is replaced: only the person who
   * controls the inbox/phone can ever complete verification.
   */
  private async createPendingAccount(
    input: {
      email?: string;
      phone?: string;
      passwordHash?: string;
      profile: RegistrationProfileInput;
      device: DeviceInfo;
      replaceUserId?: string;
      riskScore: number;
    },
    channel: OtpChannel,
    destination: string,
    ctx: RequestContext,
  ): Promise<AuthResult> {
    const sctx = this.sessionContext(ctx);
    const challenge = await withTransaction(this.pool, async (tx) => {
      if (input.replaceUserId) {
        await tx.query(`DELETE FROM users WHERE id = $1 AND status = 'pending_verification'`, [
          input.replaceUserId,
        ]);
      }
      const userId = await this.accounts
        .createAccount(tx, {
          email: input.email,
          phone: input.phone,
          passwordHash: input.passwordHash,
          profile: input.profile,
          status: 'pending_verification',
          ipHash: sctx.ipHash,
        })
        .catch((err: { code?: string }) => {
          if (err.code === '23505') {
            throw Errors.conflict(
              'ACCOUNT_EXISTS',
              'An account with these details already exists. Please sign in.',
            );
          }
          throw err;
        });
      const device = await this.sessions.upsertDevice(tx, userId, input.device, sctx);
      await this.events.record(
        {
          type: 'register',
          userId,
          ipHash: sctx.ipHash,
          country: sctx.country,
          deviceId: device.id,
          riskScore: input.riskScore,
        },
        tx,
      );
      return this.otp.create(
        {
          userId,
          purpose: 'register',
          channel,
          destination,
          ip: ctx.ip,
          locale: input.profile.locale,
        },
        tx,
      );
    });
    return { status: 'challenge_required', reason: 'verify_contact', challenge };
  }

  /* --------------------------------- sign-in --------------------------------- */

  async loginEmail(input: EmailLoginRequest, ctx: RequestContext): Promise<AuthResult> {
    const identifierHash = this.crypto.identifierHash('email', normalizeEmail(input.email));
    const ipHash = this.crypto.ipHash(ctx.ip);
    await this.risk.assertNotLocked(identifierHash);
    await this.risk.enforce(`login:ip:${ipHash}`, 60, 900, 'LOGIN_RATE_LIMITED');

    const user = await this.accounts.findByEmail(input.email);
    const ok = await this.passwords.verify(user?.passwordHash ?? null, input.password);
    if (!user || !ok) {
      const locked = await this.risk.recordLoginFailure(identifierHash);
      await this.events.record({
        type: 'login_failure',
        userId: user?.id,
        identifierHash,
        ipHash,
        country: ctx.country,
      });
      if (locked)
        await this.events.record({
          type: 'login_locked',
          userId: user?.id,
          identifierHash,
          ipHash,
        });
      throw Errors.invalidCredentials();
    }
    await this.accounts.assertCanSignIn(user);
    const failuresBefore = await this.risk.recentLoginFailures(identifierHash);
    await this.risk.clearLoginFailures(identifierHash);

    if (user.status === 'pending_verification' && user.email) {
      const challenge = await this.otp.create({
        userId: user.id,
        purpose: 'register',
        channel: 'email',
        destination: user.email,
        ip: ctx.ip,
        locale: user.locale,
      });
      return { status: 'challenge_required', reason: 'verify_contact', challenge };
    }
    return this.completeSignIn(user, 'password', input.device, ctx, {
      allowStepUp: true,
      failuresBefore,
    });
  }

  async loginPhone(input: PhoneLoginRequest, ctx: RequestContext): Promise<AuthResult> {
    await this.risk.enforce(
      `login:ip:${this.crypto.ipHash(ctx.ip)}`,
      60,
      900,
      'LOGIN_RATE_LIMITED',
    );
    const user = await this.accounts.findByPhone(input.phone);
    if (!user) {
      const challenge = await this.otp.decoy({
        purpose: 'login',
        channel: 'sms',
        destination: input.phone,
        ip: ctx.ip,
      });
      return { status: 'challenge_required', reason: 'otp_login', challenge };
    }
    const purpose = user.status === 'pending_verification' ? 'register' : 'login';
    const challenge = await this.otp.create({
      userId: user.id,
      purpose,
      channel: 'sms',
      destination: input.phone,
      ip: ctx.ip,
      locale: user.locale,
    });
    return {
      status: 'challenge_required',
      reason: purpose === 'register' ? 'verify_contact' : 'otp_login',
      challenge,
    };
  }

  async verifyOtp(input: OtpVerifyRequest, ctx: RequestContext): Promise<AuthResult> {
    if (!input.device) throw Errors.validation({ device: 'Device information is required' });
    const challenge = await this.otp.verify(input.challengeId, input.code, [
      'register',
      'login',
      'step_up',
    ]);
    const user = challenge.userId ? await this.accounts.findById(challenge.userId) : null;
    if (!user) throw Errors.invalidCode();

    if (challenge.purpose === 'register' || challenge.purpose === 'login') {
      if (user.status === 'pending_verification') {
        await this.accounts.activate(this.pool, user.id, challenge.channel);
        user.status = 'active';
        if (challenge.channel === 'email') user.emailVerified = true;
        else user.phoneVerified = true;
      }
      await this.accounts.assertCanSignIn(user);
      const method: AuthMethod = challenge.purpose === 'register' ? 'register' : 'otp';
      // Fresh registrations never have MFA; OTP logins still honour it.
      return this.completeSignIn(user, method, input.device, ctx, { allowStepUp: false });
    }

    // step_up: the first factor already succeeded; the OTP proves contact ownership.
    await this.accounts.assertCanSignIn(user);
    const method = (challenge.context.method as AuthMethod | undefined) ?? 'password';
    return this.issueSession(user, method, input.device, ctx, false);
  }

  async verifyMfa(input: MfaVerifyRequest, ctx: RequestContext): Promise<AuthResult> {
    const payload = await this.tokenService.verifyPurposeToken('mfa', input.mfaToken);
    await this.risk.enforce(
      `mfa:${payload.jti}`,
      5,
      MFA_TOKEN_TTL_SECONDS,
      'MFA_ATTEMPTS_EXCEEDED',
    );
    const ok = await this.mfa.verifyAny(payload.sub, (input.code ?? input.recoveryCode)!);
    if (!ok) {
      await this.events.record({
        type: 'login_failure',
        userId: payload.sub,
        ipHash: this.crypto.ipHash(ctx.ip),
        detail: { step: 'mfa' },
      });
      throw Errors.invalidCode();
    }
    // Each MFA token can complete exactly one sign-in.
    const fresh = await this.redis.set(
      `auth:mfa:used:${payload.jti}`,
      '1',
      'EX',
      MFA_TOKEN_TTL_SECONDS,
      'NX',
    );
    if (fresh !== 'OK') throw Errors.unauthorized('This step has expired. Please start again.');
    const user = await this.accounts.findById(payload.sub);
    if (!user) throw Errors.unauthorized();
    await this.accounts.assertCanSignIn(user);
    return this.issueSession(
      user,
      payload.method as AuthMethod,
      payload.dev as DeviceInfo,
      ctx,
      true,
    );
  }

  /**
   * Final checks before a session is issued: MFA, then suspicious-login step-up
   * (new device in a new country, or after recent failed attempts).
   */
  private async completeSignIn(
    user: UserRecord,
    method: AuthMethod,
    device: DeviceInfo,
    ctx: RequestContext,
    opts: { allowStepUp: boolean; failuresBefore?: number },
  ): Promise<AuthResult> {
    if (user.mfaEnabled) {
      const { token, expiresAt } = await this.tokenService.signPurposeToken(
        'mfa',
        user.id,
        { method, dev: device },
        MFA_TOKEN_TTL_SECONDS,
      );
      await this.events.record({
        type: 'mfa_challenge',
        userId: user.id,
        ipHash: this.crypto.ipHash(ctx.ip),
      });
      return { status: 'mfa_required', mfaToken: token, expiresAt: expiresAt.toISOString() };
    }

    if (opts.allowStepUp) {
      const history = await this.sessions.deviceHistory(user.id, device.installationId);
      const newDevice = !history.known && history.deviceCount > 0;
      const newCountry = Boolean(
        ctx.country && history.countries.length > 0 && !history.countries.includes(ctx.country),
      );
      const recentFailures = (opts.failuresBefore ?? 0) >= 3;
      if (newDevice && (newCountry || recentFailures)) {
        const target: { channel: OtpChannel; to: string } | null =
          user.email && user.emailVerified
            ? { channel: 'email', to: user.email }
            : user.phone && user.phoneVerified
              ? { channel: 'sms', to: user.phone }
              : null;
        if (target) {
          const riskScore = newCountry && recentFailures ? 90 : 70;
          const challenge = await withTransaction(this.pool, async (tx) => {
            await insertOutboxEvent(tx, {
              aggregateType: 'user',
              aggregateId: user.id,
              eventType: 'auth.suspicious_login',
              payload: {
                userId: user.id,
                country: ctx.country,
                platform: device.platform,
                at: new Date().toISOString(),
              },
            });
            return this.otp.create(
              {
                userId: user.id,
                purpose: 'step_up',
                channel: target.channel,
                destination: target.to,
                ip: ctx.ip,
                locale: user.locale,
                context: { method },
              },
              tx,
            );
          });
          await this.events.record({
            type: 'suspicious_login',
            userId: user.id,
            ipHash: this.crypto.ipHash(ctx.ip),
            country: ctx.country,
            riskScore,
            detail: { newCountry, recentFailures },
          });
          return { status: 'challenge_required', reason: 'suspicious_login', challenge };
        }
      }
    }
    return this.issueSession(user, method, device, ctx, false);
  }

  private async issueSession(
    user: UserRecord,
    method: AuthMethod,
    device: DeviceInfo,
    ctx: RequestContext,
    mfaVerified: boolean,
  ): Promise<AuthResult> {
    const sctx = this.sessionContext(ctx);
    const tokens = await this.sessions.create({
      userId: user.id,
      device,
      method,
      mfaVerified,
      ctx: sctx,
    });
    await this.events.record({
      type: method === 'google' || method === 'apple' ? 'social_login' : 'login_success',
      userId: user.id,
      ipHash: sctx.ipHash,
      country: sctx.country,
      detail: { method, mfa: mfaVerified },
    });
    await this.pool.query('UPDATE users SET last_active_at = now() WHERE id = $1', [user.id]);
    return { status: 'authenticated', tokens, user: await this.accounts.toAuthUser(user.id) };
  }

  async refresh(refreshToken: string, ctx: RequestContext) {
    const { tokens, userId } = await this.sessions.refresh(refreshToken, this.sessionContext(ctx));
    return {
      status: 'authenticated' as const,
      tokens,
      user: await this.accounts.toAuthUser(userId),
    };
  }

  async logout(userId: string, sessionId: string, ctx: RequestContext) {
    await this.sessions.revoke(userId, sessionId, 'logout');
    await this.events.record({ type: 'logout', userId, ipHash: this.crypto.ipHash(ctx.ip) });
  }

  /* ----------------------------- password recovery ----------------------------- */

  async forgotPassword(input: ForgotPasswordRequest, ctx: RequestContext) {
    const channel: OtpChannel = input.email ? 'email' : 'sms';
    const destination = (input.email ?? input.phone)!;
    const user = input.email
      ? await this.accounts.findByEmail(input.email)
      : await this.accounts.findByPhone(destination);
    if (!user || user.status === 'deleted' || user.status === 'banned') {
      return this.otp.decoy({ purpose: 'password_reset', channel, destination, ip: ctx.ip });
    }
    return this.otp.create({
      userId: user.id,
      purpose: 'password_reset',
      channel,
      destination,
      ip: ctx.ip,
      locale: user.locale,
    });
  }

  async resetPassword(input: ResetPasswordRequest, ctx: RequestContext) {
    const challenge = await this.otp.verify(input.challengeId, input.code, ['password_reset']);
    if (!challenge.userId) throw Errors.invalidCode();
    const user = await this.accounts.findById(challenge.userId);
    if (!user) throw Errors.invalidCode();
    await this.setPassword(user.id, input.newPassword);
    // Proving control of the contact also verifies it.
    await this.accounts.activate(this.pool, user.id, challenge.channel);
    await this.sessions.revokeAll(user.id, 'password_changed');
    if (user.email)
      await this.risk.clearLoginFailures(
        this.crypto.identifierHash('email', normalizeEmail(user.email)),
      );
    if (user.email)
      await this.redis.del(
        `auth:lock:${this.crypto.identifierHash('email', normalizeEmail(user.email))}`,
      );
    await this.events.record({
      type: 'password_reset',
      userId: user.id,
      ipHash: this.crypto.ipHash(ctx.ip),
    });
    return { status: 'ok' as const };
  }

  async changePassword(
    userId: string,
    sessionId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.accounts.findById(userId);
    if (!user) throw Errors.unauthorized();
    if (user.passwordHash) {
      if (!(await this.passwords.verify(user.passwordHash, currentPassword)))
        throw Errors.invalidCredentials();
    } else {
      await this.assertRecentAuth(sessionId);
    }
    await this.setPassword(userId, newPassword);
    await this.sessions.revokeAll(userId, 'password_changed', sessionId);
    await this.events.record({ type: 'password_changed', userId });
  }

  private async setPassword(userId: string, password: string) {
    const hash = await this.passwords.hash(password);
    await withTransaction(this.pool, async (tx) => {
      await tx.query(
        `INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
        [userId, hash],
      );
      await tx.query('UPDATE users SET password_changed_at = now() WHERE id = $1', [userId]);
      await insertOutboxEvent(tx, {
        aggregateType: 'user',
        aggregateId: userId,
        eventType: 'auth.password_changed',
        payload: { userId, at: new Date().toISOString() },
      });
    });
  }

  async assertRecentAuth(sessionId: string) {
    const meta = await this.sessions.sessionMeta(sessionId);
    if (!meta || Date.now() - meta.created_at.getTime() > RECENT_AUTH_SECONDS * 1000) {
      throw Errors.forbidden('REAUTH_REQUIRED', 'Please sign in again to confirm it is you.');
    }
  }

  /* ---------------------------------- social ---------------------------------- */

  async loginGoogle(input: GoogleLoginRequest, ctx: RequestContext) {
    return this.socialLogin(await this.social.verifyGoogle(input.idToken), input.device, ctx);
  }

  async loginApple(input: AppleLoginRequest, ctx: RequestContext) {
    return this.socialLogin(
      await this.social.verifyApple(input.identityToken, input.rawNonce),
      input.device,
      ctx,
    );
  }

  private async socialLogin(
    identity: VerifiedIdentity,
    device: DeviceInfo,
    ctx: RequestContext,
  ): Promise<AuthResult> {
    const { rows } = await this.pool.query<{ user_id: string }>(
      `UPDATE auth_identities SET last_used_at = now() WHERE provider = $1 AND provider_subject = $2 RETURNING user_id`,
      [identity.provider, identity.subject],
    );
    if (rows[0]) {
      const user = await this.accounts.findById(rows[0].user_id);
      if (!user) throw Errors.unauthorized();
      await this.accounts.assertCanSignIn(user);
      return this.completeSignIn(user, identity.provider, device, ctx, { allowStepUp: false });
    }
    if (identity.email && (await this.accounts.findByEmail(identity.email))) {
      // Never auto-link: the existing owner must sign in and link from settings.
      throw Errors.conflict(
        'ACCOUNT_EXISTS_LINK_REQUIRED',
        'An account with this email already exists. Sign in with your password, then link this sign-in method in Settings.',
      );
    }
    const { token, expiresAt } = await this.tokenService.signPurposeToken(
      'social',
      `${identity.provider}:${identity.subject}`,
      {
        provider: identity.provider,
        psub: identity.subject,
        email: identity.email,
        ev: identity.emailVerified,
      },
      SOCIAL_TOKEN_TTL_SECONDS,
    );
    return {
      status: 'registration_required',
      socialToken: token,
      email: identity.email,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async completeSocialRegistration(
    input: SocialCompleteRequest,
    ctx: RequestContext,
  ): Promise<AuthResult> {
    const payload = await this.tokenService.verifyPurposeToken('social', input.socialToken);
    const used = await this.redis.set(
      `auth:social:used:${payload.jti}`,
      '1',
      'EX',
      SOCIAL_TOKEN_TTL_SECONDS,
      'NX',
    );
    if (used !== 'OK') throw Errors.unauthorized('This step has expired. Please start again.');
    const riskScore = await this.assertRegistrationAllowed(input.device, undefined, ctx);
    const provider = payload.provider as 'google' | 'apple';
    const email = payload.ev === true && typeof payload.email === 'string' ? payload.email : null;
    if (email && (await this.accounts.findByEmail(email))) {
      throw Errors.conflict(
        'ACCOUNT_EXISTS_LINK_REQUIRED',
        'An account with this email already exists. Please sign in.',
      );
    }
    const sctx = this.sessionContext(ctx);
    const userId = await withTransaction(this.pool, async (tx) => {
      const id = await this.accounts
        .createAccount(tx, {
          email: email ?? undefined,
          emailVerified: Boolean(email),
          profile: input,
          status: 'active',
          identity: { provider, subject: String(payload.psub), email },
          ipHash: sctx.ipHash,
        })
        .catch((err: { code?: string }) => {
          if (err.code === '23505')
            throw Errors.conflict('ACCOUNT_EXISTS', 'This account already exists. Please sign in.');
          throw err;
        });
      await this.events.record(
        { type: 'register', userId: id, ipHash: sctx.ipHash, riskScore, detail: { provider } },
        tx,
      );
      return id;
    });
    const user = await this.accounts.findById(userId);
    return this.issueSession(user!, provider, input.device, ctx, false);
  }

  async linkIdentity(userId: string, identity: VerifiedIdentity) {
    try {
      await this.pool.query(
        `INSERT INTO auth_identities (user_id, provider, provider_subject, email) VALUES ($1, $2, $3, $4)`,
        [userId, identity.provider, identity.subject, identity.email],
      );
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict(
          'IDENTITY_ALREADY_LINKED',
          'This sign-in method is already linked to an account.',
        );
      }
      throw err;
    }
    return this.accounts.toAuthUser(userId);
  }

  async unlinkIdentity(userId: string, provider: 'google' | 'apple'): Promise<AuthUser> {
    const user = await this.accounts.toAuthUser(userId);
    const remaining =
      (user.hasPassword && (user.emailVerified || user.phoneVerified) ? 1 : 0) +
      (user.phoneVerified ? 1 : 0) +
      user.linkedProviders.filter((p) => p !== provider).length;
    if (remaining === 0) {
      throw Errors.conflict(
        'LAST_SIGN_IN_METHOD',
        'Add another way to sign in before removing this one.',
      );
    }
    await this.pool.query('DELETE FROM auth_identities WHERE user_id = $1 AND provider = $2', [
      userId,
      provider,
    ]);
    return this.accounts.toAuthUser(userId);
  }

  verifyGoogleIdentity(idToken: string) {
    return this.social.verifyGoogle(idToken);
  }

  verifyAppleIdentity(identityToken: string, rawNonce: string) {
    return this.social.verifyApple(identityToken, rawNonce);
  }

  /* ------------------------------- contact changes ------------------------------- */

  async startContactChange(
    userId: string,
    channel: OtpChannel,
    value: string,
    ctx: RequestContext,
  ) {
    const other =
      channel === 'email'
        ? await this.accounts.findByEmail(value)
        : await this.accounts.findByPhone(value);
    if (other && other.id !== userId) {
      throw Errors.conflict(
        channel === 'email' ? 'EMAIL_IN_USE' : 'PHONE_IN_USE',
        'This contact is already used by another account.',
      );
    }
    if (channel === 'email' && isDisposableEmail(value)) {
      throw new AppError(422, 'DISPOSABLE_EMAIL', 'Please use a permanent email address.');
    }
    const user = await this.accounts.findById(userId);
    return this.otp.create({
      userId,
      purpose: channel === 'email' ? 'verify_email' : 'verify_phone',
      channel,
      destination: value,
      pendingValue: value,
      ip: ctx.ip,
      locale: user?.locale,
    });
  }

  async confirmContactChange(
    userId: string,
    channel: OtpChannel,
    challengeId: string,
    code: string,
  ) {
    const challenge = await this.otp.verify(challengeId, code, [
      channel === 'email' ? 'verify_email' : 'verify_phone',
    ]);
    if (challenge.userId !== userId || !challenge.pendingValue) throw Errors.invalidCode();
    try {
      if (channel === 'email') {
        await this.pool.query(
          `UPDATE users SET email = $2, email_normalized = $3, email_verified_at = now() WHERE id = $1`,
          [userId, challenge.pendingValue, normalizeEmail(challenge.pendingValue)],
        );
      } else {
        await this.pool.query(
          `UPDATE users SET phone_e164 = $2, phone_verified_at = now() WHERE id = $1`,
          [userId, challenge.pendingValue],
        );
      }
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('CONTACT_IN_USE', 'This contact is already used by another account.');
      }
      throw err;
    }
    await this.events.record({ type: 'contact_changed', userId, detail: { channel } });
    return this.accounts.toAuthUser(userId);
  }

  /* ---------------------------------- deletion ---------------------------------- */

  async requestDeletion(
    userId: string,
    sessionId: string,
    password: string | undefined,
    reason: string | undefined,
  ) {
    const user = await this.accounts.findById(userId);
    if (!user) throw Errors.unauthorized();
    if (user.passwordHash) {
      if (!password || !(await this.passwords.verify(user.passwordHash, password))) {
        throw Errors.invalidCredentials();
      }
    } else {
      await this.assertRecentAuth(sessionId);
    }
    const scheduledFor = await this.accounts.scheduleDeletion(userId, sessionId, reason);
    return { scheduledFor: scheduledFor.toISOString() };
  }
}
