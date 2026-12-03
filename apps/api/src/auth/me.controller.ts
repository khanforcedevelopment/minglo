import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiEnv } from '@minglo/config';
import {
  accountDeletionRequestSchema,
  appleLoginRequestSchema,
  changeEmailRequestSchema,
  changePasswordRequestSchema,
  changePhoneRequestSchema,
  googleLoginRequestSchema,
  otpVerifyRequestSchema,
  totpCodeRequestSchema,
  z,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { Errors } from '../common/app-error';
import { Req, buildRequestContext } from '../common/request-context';
import { ZodBody } from '../common/zod-validation.pipe';
import { API_ENV } from '../infra/tokens';
import { AccountService } from './account.service';
import { type AuthContext, AuthGuard, CurrentAuth } from './auth.guard';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { SessionService } from './session.service';

const strict = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });
const contactConfirmSchema = otpVerifyRequestSchema.pick({ challengeId: true, code: true });
const mfaDisableSchema = z.object({ code: z.string().trim().min(6).max(20) });
const identityLinkSchema = z.union([
  googleLoginRequestSchema.omit({ device: true }).extend({ provider: z.literal('google') }),
  appleLoginRequestSchema.omit({ device: true }).extend({ provider: z.literal('apple') }),
]);

@ApiTags('me')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1/me')
export class MeController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly auth: AuthService,
    private readonly accounts: AccountService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Current account' })
  me(@CurrentAuth() auth: AuthContext) {
    return this.accounts.toAuthUser(auth.userId);
  }

  /* -------------------------------- sessions -------------------------------- */

  @Get('sessions')
  @ApiOperation({ summary: 'Signed-in devices' })
  async listSessions(@CurrentAuth() auth: AuthContext) {
    return { items: await this.sessions.list(auth.userId, auth.sessionId) };
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out one device' })
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const ok = await this.sessions.revoke(auth.userId, id, 'user_revoked');
    if (!ok) throw Errors.forbidden('SESSION_NOT_FOUND', 'That device is already signed out.');
  }

  @Post('sessions/revoke-others')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign out every other device' })
  async revokeOthers(@CurrentAuth() auth: AuthContext) {
    return { revoked: await this.sessions.revokeAll(auth.userId, 'user_revoked', auth.sessionId) };
  }

  /* -------------------------------- password -------------------------------- */

  @Post('password')
  @HttpCode(204)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Change (or set) password; signs out other devices' })
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(changePasswordRequestSchema))
    body: { currentPassword: string; newPassword: string },
  ) {
    await this.auth.changePassword(
      auth.userId,
      auth.sessionId,
      body.currentPassword,
      body.newPassword,
    );
  }

  /* ---------------------------------- MFA ---------------------------------- */

  @Post('mfa/totp/setup')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Start authenticator-app setup' })
  async mfaSetup(@CurrentAuth() auth: AuthContext) {
    const user = await this.accounts.toAuthUser(auth.userId);
    return this.mfa.beginSetup(
      auth.userId,
      user.email ?? user.phone ?? user.displayName ?? 'account',
    );
  }

  @Post('mfa/totp/enable')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Confirm setup with a code; returns one-time recovery codes' })
  mfaEnable(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(totpCodeRequestSchema)) body: { code: string },
  ) {
    return this.mfa.enable(auth.userId, body.code, auth.sessionId);
  }

  @Post('mfa/totp/disable')
  @HttpCode(204)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Turn off two-step verification (authenticator or recovery code)' })
  async mfaDisable(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(mfaDisableSchema)) body: { code: string },
  ) {
    await this.mfa.disable(auth.userId, body.code, auth.sessionId);
  }

  @Post('mfa/recovery-codes')
  @HttpCode(200)
  @strict(5, '10 minutes')
  @ApiOperation({ summary: 'Replace recovery codes' })
  mfaRecovery(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(totpCodeRequestSchema)) body: { code: string },
  ) {
    return this.mfa.regenerateRecoveryCodes(auth.userId, body.code);
  }

  /* ----------------------------- contact changes ----------------------------- */

  @Post('email')
  @HttpCode(202)
  @strict(5, '10 minutes')
  @ApiOperation({ summary: 'Add, change or re-verify email; sends a code to the new address' })
  startEmail(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(changeEmailRequestSchema)) body: { email: string },
    @Req() req: FastifyRequest,
  ) {
    return this.auth.startContactChange(
      auth.userId,
      'email',
      body.email,
      buildRequestContext(req, this.env.TRUSTED_COUNTRY_HEADER),
    );
  }

  @Post('email/verify')
  @HttpCode(200)
  @strict(20, '10 minutes')
  confirmEmail(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(contactConfirmSchema)) body: { challengeId: string; code: string },
  ) {
    return this.auth.confirmContactChange(auth.userId, 'email', body.challengeId, body.code);
  }

  @Post('phone')
  @HttpCode(202)
  @strict(5, '10 minutes')
  @ApiOperation({ summary: 'Add, change or re-verify phone; sends a code by SMS' })
  startPhone(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(changePhoneRequestSchema)) body: { phone: string },
    @Req() req: FastifyRequest,
  ) {
    return this.auth.startContactChange(
      auth.userId,
      'sms',
      body.phone,
      buildRequestContext(req, this.env.TRUSTED_COUNTRY_HEADER),
    );
  }

  @Post('phone/verify')
  @HttpCode(200)
  @strict(20, '10 minutes')
  confirmPhone(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(contactConfirmSchema)) body: { challengeId: string; code: string },
  ) {
    return this.auth.confirmContactChange(auth.userId, 'sms', body.challengeId, body.code);
  }

  /* ------------------------------ linked sign-ins ------------------------------ */

  @Post('identities')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Link Google or Apple sign-in to this account' })
  async link(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(identityLinkSchema)) body: z.infer<typeof identityLinkSchema>,
  ) {
    const identity =
      body.provider === 'google'
        ? await this.auth.verifyGoogleIdentity(body.idToken)
        : await this.auth.verifyAppleIdentity(body.identityToken, body.rawNonce);
    return this.auth.linkIdentity(auth.userId, identity);
  }

  @Delete('identities/:provider')
  @ApiOperation({ summary: 'Unlink Google or Apple (another sign-in method must remain)' })
  unlink(@CurrentAuth() auth: AuthContext, @Param('provider') provider: string) {
    if (provider !== 'google' && provider !== 'apple')
      throw Errors.validation({ provider: 'Unknown provider' });
    return this.auth.unlinkIdentity(auth.userId, provider);
  }

  /* --------------------------------- deletion --------------------------------- */

  @Post('deletion')
  @HttpCode(202)
  @strict(5, '10 minutes')
  @ApiOperation({ summary: 'Schedule account deletion after the grace period' })
  requestDeletion(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(accountDeletionRequestSchema)) body: { password?: string; reason?: string },
  ) {
    return this.auth.requestDeletion(auth.userId, auth.sessionId, body.password, body.reason);
  }

  @Delete('deletion')
  @ApiOperation({ summary: 'Cancel a scheduled deletion' })
  async cancelDeletion(@CurrentAuth() auth: AuthContext) {
    return { cancelled: await this.accounts.cancelDeletion(auth.userId) };
  }
}
