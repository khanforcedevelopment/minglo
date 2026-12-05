import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AnalyticsBatchInput,
  type ClaimReferralInput,
  type NotificationPreferencesInput,
  adsConsentSchema,
  analyticsBatchSchema,
  claimReferralSchema,
  notificationPreferencesSchema,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { SessionService } from '../auth/session.service';
import { TokenService } from '../auth/token.service';
import { ZodBody } from '../common/zod-validation.pipe';
import { AdsService } from './ads.service';
import { GrowthService } from './growth.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('growth')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class GrowthController {
  constructor(
    private readonly growth: GrowthService,
    private readonly ads: AdsService,
  ) {}

  @Get('growth/referral')
  @ApiOperation({ summary: 'Your invite code, link and referral results' })
  referral(@CurrentAuth() a: AuthContext) {
    return this.growth.referral(a.userId);
  }

  @Post('growth/referral/claim')
  @HttpCode(200)
  @limit(5, '1 hour')
  @ApiOperation({ summary: 'Use an invite code (new accounts only, once)' })
  claim(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(claimReferralSchema)) body: ClaimReferralInput,
  ) {
    return this.growth.claim(a.userId, body);
  }

  @Post('growth/welcome')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Claim the one-time welcome reward (points)' })
  welcome(@CurrentAuth() a: AuthContext) {
    return this.growth.welcome(a.userId);
  }

  @Get('growth/announcements')
  @ApiOperation({ summary: 'Feature announcements and campaigns for you' })
  announcements(@CurrentAuth() a: AuthContext) {
    return this.growth.announcements(a.userId);
  }

  @Post('growth/announcements/:id/dismiss')
  @HttpCode(204)
  @ApiOperation({ summary: 'Hide an announcement' })
  async dismiss(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.growth.dismiss(a.userId, id);
  }

  @Get('notification-preferences')
  @ApiOperation({ summary: 'Which push notifications you get' })
  preferences(@CurrentAuth() a: AuthContext) {
    return this.growth.preferences(a.userId);
  }

  @Patch('notification-preferences')
  @ApiOperation({ summary: 'Turn push notification categories on or off' })
  updatePreferences(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(notificationPreferencesSchema)) body: NotificationPreferencesInput,
  ) {
    return this.growth.updatePreferences(a.userId, body);
  }

  @Get('ads/config')
  @ApiOperation({ summary: 'Whether ads show for you, placements and frequency caps' })
  adsConfig(@CurrentAuth() a: AuthContext) {
    return this.ads.config(a.userId);
  }

  @Post('ads/consent')
  @HttpCode(204)
  @limit(20, '1 minute')
  @ApiOperation({ summary: 'Record your personalised-ads choice' })
  async adsConsent(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(adsConsentSchema)) body: { personalized: boolean },
  ) {
    await this.ads.consent(a.userId, body.personalized);
  }
}

/** Onboarding analytics work before sign-up, so a token is optional here. */
@ApiTags('growth')
@Controller('v1/analytics')
export class AnalyticsController {
  constructor(
    private readonly growth: GrowthService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
  ) {}

  @Post('events')
  @HttpCode(200)
  @limit(30, '1 minute')
  @ApiOperation({ summary: 'Onboarding funnel events (whitelisted names, no personal data)' })
  async events(
    @Req() req: FastifyRequest,
    @Body(new ZodBody(analyticsBatchSchema)) body: AnalyticsBatchInput,
  ) {
    return this.growth.track(await this.userFrom(req), body);
  }

  private async userFrom(req: FastifyRequest): Promise<string | null> {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    try {
      const claims = await this.tokens.verifyAccessToken(header.slice(7).trim());
      return (await this.sessions.isRevoked(claims.sid, claims.sub)) ? null : claims.sub;
    } catch {
      return null;
    }
  }
}

/** AdMob calls this with a signed query string; no user token. */
@ApiTags('growth')
@Controller('v1/ads/admob')
export class AdmobCallbackController {
  constructor(private readonly ads: AdsService) {}

  @Get('ssv')
  @limit(600, '1 minute')
  @ApiOperation({ summary: 'AdMob rewarded-ad server-side verification callback' })
  ssv(@Req() req: FastifyRequest) {
    const url = req.raw.url ?? '';
    const q = url.indexOf('?');
    return this.ads.ssv(q >= 0 ? url.slice(q + 1) : '');
  }
}
