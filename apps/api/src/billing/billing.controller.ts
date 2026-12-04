import { Body, Controller, Get, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type RedeemPromoInput, redeemPromoSchema } from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { BillingService } from './billing.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('membership')
  @ApiOperation({ summary: 'Your membership tier and perks, as verified by the server' })
  membership(@CurrentAuth() a: AuthContext) {
    return this.billing.membership(a.userId);
  }

  @Get('products')
  @ApiOperation({
    summary: 'Store product ids for each tier and period (prices come from the store)',
  })
  products() {
    return this.billing.products();
  }

  @Post('sync')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Re-check your purchases with the store (after buying or restoring)' })
  sync(@CurrentAuth() a: AuthContext) {
    return this.billing.sync(a.userId);
  }

  @Post('promo')
  @HttpCode(200)
  @limit(10, '10 minutes')
  @ApiOperation({ summary: 'Redeem a promotional membership code' })
  redeem(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(redeemPromoSchema)) body: RedeemPromoInput,
  ) {
    return this.billing.redeem(a.userId, body.code);
  }
}

/** RevenueCat calls this; it is authenticated by the webhook secret, not a user token. */
@ApiTags('billing')
@Controller('v1/billing/webhooks')
export class BillingWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Post('revenuecat')
  @HttpCode(200)
  @limit(1200, '1 minute')
  @ApiOperation({
    summary: 'RevenueCat webhook (Authorization header and optional HMAC signature)',
  })
  revenuecat(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers() headers: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    return this.billing.webhook(headers, req.rawBody ?? Buffer.alloc(0), body);
  }
}
