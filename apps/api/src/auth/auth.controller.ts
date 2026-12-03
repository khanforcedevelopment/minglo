import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiEnv } from '@minglo/config';
import {
  appleLoginRequestSchema,
  emailLoginRequestSchema,
  forgotPasswordRequestSchema,
  googleLoginRequestSchema,
  mfaVerifyRequestSchema,
  otpResendRequestSchema,
  otpVerifyRequestSchema,
  phoneLoginRequestSchema,
  refreshRequestSchema,
  registerEmailRequestSchema,
  registerPhoneRequestSchema,
  resetPasswordRequestSchema,
  socialCompleteRequestSchema,
} from '@minglo/validation';
import type {
  AppleLoginRequest,
  EmailLoginRequest,
  ForgotPasswordRequest,
  GoogleLoginRequest,
  MfaVerifyRequest,
  OtpVerifyRequest,
  PhoneLoginRequest,
  RegisterEmailRequest,
  RegisterPhoneRequest,
  ResetPasswordRequest,
  SocialCompleteRequest,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { ZodBody } from '../common/zod-validation.pipe';
import { Req, buildRequestContext } from '../common/request-context';
import { API_ENV } from '../infra/tokens';
import { AccountService } from './account.service';
import { type AuthContext, AuthGuard, CurrentAuth } from './auth.guard';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';

/** Per-IP limits on top of the global limiter (enforced in Redis across instances). */
const strict = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly auth: AuthService,
    private readonly otp: OtpService,
    private readonly accounts: AccountService,
  ) {}

  private ctx(req: FastifyRequest) {
    return buildRequestContext(req, this.env.TRUSTED_COUNTRY_HEADER);
  }

  @Post('register/email')
  @HttpCode(201)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Register with email + password; sends a verification code' })
  registerEmail(
    @Body(new ZodBody(registerEmailRequestSchema)) body: RegisterEmailRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.registerEmail(body, this.ctx(req));
  }

  @Post('register/phone')
  @HttpCode(201)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Register with a phone number; sends a verification code' })
  registerPhone(
    @Body(new ZodBody(registerPhoneRequestSchema)) body: RegisterPhoneRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.registerPhone(body, this.ctx(req));
  }

  @Post('otp/verify')
  @HttpCode(200)
  @strict(30, '10 minutes')
  @ApiOperation({ summary: 'Verify a registration, login or step-up code' })
  verifyOtp(
    @Body(new ZodBody(otpVerifyRequestSchema)) body: OtpVerifyRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.verifyOtp(body, this.ctx(req));
  }

  @Post('otp/resend')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Send a new code for an open challenge' })
  resendOtp(
    @Body(new ZodBody(otpResendRequestSchema)) body: { challengeId: string },
    @Req() req: FastifyRequest,
  ) {
    return this.otp.resend(body.challengeId, req.ip, async (userId, row) => {
      if (!userId) return null;
      const user = await this.accounts.findById(userId);
      return row.channel === 'email' ? (user?.email ?? null) : (user?.phone ?? null);
    });
  }

  @Post('login/email')
  @HttpCode(200)
  @strict(20, '10 minutes')
  @ApiOperation({ summary: 'Sign in with email + password' })
  loginEmail(
    @Body(new ZodBody(emailLoginRequestSchema)) body: EmailLoginRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.loginEmail(body, this.ctx(req));
  }

  @Post('login/phone')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Request a sign-in code by SMS' })
  loginPhone(
    @Body(new ZodBody(phoneLoginRequestSchema)) body: PhoneLoginRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.loginPhone(body, this.ctx(req));
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @strict(20, '10 minutes')
  @ApiOperation({ summary: 'Complete sign-in with an authenticator or recovery code' })
  verifyMfa(
    @Body(new ZodBody(mfaVerifyRequestSchema)) body: MfaVerifyRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.verifyMfa(body, this.ctx(req));
  }

  @Post('social/google')
  @HttpCode(200)
  @strict(20, '10 minutes')
  @ApiOperation({ summary: 'Sign in with a Google ID token' })
  google(
    @Body(new ZodBody(googleLoginRequestSchema)) body: GoogleLoginRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.loginGoogle(body, this.ctx(req));
  }

  @Post('social/apple')
  @HttpCode(200)
  @strict(20, '10 minutes')
  @ApiOperation({ summary: 'Sign in with an Apple identity token' })
  apple(
    @Body(new ZodBody(appleLoginRequestSchema)) body: AppleLoginRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.loginApple(body, this.ctx(req));
  }

  @Post('social/complete')
  @HttpCode(201)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Finish creating an account after Google/Apple sign-in' })
  socialComplete(
    @Body(new ZodBody(socialCompleteRequestSchema)) body: SocialCompleteRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.completeSocialRegistration(body, this.ctx(req));
  }

  @Post('refresh')
  @HttpCode(200)
  @strict(60, '10 minutes')
  @ApiOperation({ summary: 'Rotate the refresh token and get a new access token' })
  refresh(
    @Body(new ZodBody(refreshRequestSchema)) body: { refreshToken: string },
    @Req() req: FastifyRequest,
  ) {
    return this.auth.refresh(body.refreshToken, this.ctx(req));
  }

  @Post('password/forgot')
  @HttpCode(202)
  @strict(5, '10 minutes')
  @ApiOperation({
    summary: 'Send a password reset code (same response whether or not the account exists)',
  })
  forgot(
    @Body(new ZodBody(forgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.forgotPassword(body, this.ctx(req));
  }

  @Post('password/reset')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({ summary: 'Set a new password with a reset code; signs out all devices' })
  reset(
    @Body(new ZodBody(resetPasswordRequestSchema)) body: ResetPasswordRequest,
    @Req() req: FastifyRequest,
  ) {
    return this.auth.resetPassword(body, this.ctx(req));
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(@CurrentAuth() auth: AuthContext, @Req() req: FastifyRequest) {
    await this.auth.logout(auth.userId, auth.sessionId, this.ctx(req));
  }
}
