import { Module } from '@nestjs/common';
import { AccountService } from './account.service';
import { AuthController } from './auth.controller';
import { AuthCrypto } from './auth-crypto.service';
import { AuthEventsService } from './auth-events.service';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { MeController } from './me.controller';
import { MfaService } from './mfa.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { RiskService } from './risk.service';
import { SessionService } from './session.service';
import { SocialAuthService } from './social.service';
import { TokenService } from './token.service';

@Module({
  controllers: [AuthController, MeController],
  providers: [
    AccountService,
    AuthCrypto,
    AuthEventsService,
    AuthGuard,
    AuthService,
    MfaService,
    OtpService,
    PasswordService,
    RiskService,
    SessionService,
    SocialAuthService,
    TokenService,
  ],
  exports: [AuthGuard, TokenService, SessionService, AccountService, AuthCrypto, RiskService],
})
export class AuthModule {}
