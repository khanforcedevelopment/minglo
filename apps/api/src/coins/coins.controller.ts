import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CoinHistoryQuery,
  type CoinSpendInput,
  type GiftHistoryQuery,
  type SendGiftInput,
  coinHistoryQuerySchema,
  coinSpendSchema,
  giftHistoryQuerySchema,
  sendGiftSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { CoinsService } from './coins.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('coins')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class CoinsController {
  constructor(private readonly coins: CoinsService) {}

  @Get('coins/wallet')
  @ApiOperation({ summary: 'Your coin balance, extra Super Likes and coin prices' })
  wallet(@CurrentAuth() a: AuthContext) {
    return this.coins.wallet(a.userId);
  }

  @Get('coins/packages')
  @ApiOperation({ summary: 'Coin packages (store product ids; prices come from the store)' })
  packages() {
    return this.coins.packages();
  }

  @Get('coins/history')
  @ApiOperation({ summary: 'Your coin ledger, newest first (all, purchases or spending)' })
  history(
    @CurrentAuth() a: AuthContext,
    @Query(new ZodBody(coinHistoryQuerySchema)) q: CoinHistoryQuery,
  ) {
    return this.coins.history(a.userId, q);
  }

  @Post('coins/sync')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Credit store coin purchases the server has not seen yet' })
  sync(@CurrentAuth() a: AuthContext) {
    return this.coins.sync(a.userId);
  }

  @Post('coins/spend/boost')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Spend coins on a profile boost' })
  boost(@CurrentAuth() a: AuthContext, @Body(new ZodBody(coinSpendSchema)) body: CoinSpendInput) {
    return this.coins.buyBoost(a.userId, body);
  }

  @Post('coins/spend/super-likes')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Spend coins on extra Super Likes (used after the daily allowance)' })
  superLikes(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(coinSpendSchema)) body: CoinSpendInput,
  ) {
    return this.coins.buySuperLikes(a.userId, body);
  }

  @Get('gifts/catalog')
  @ApiOperation({ summary: 'Gift catalog' })
  catalog() {
    return this.coins.catalog();
  }

  @Post('gifts')
  @limit(60, '1 minute')
  @ApiOperation({ summary: 'Send a gift in a chat, a live stream or on a profile' })
  send(@CurrentAuth() a: AuthContext, @Body(new ZodBody(sendGiftSchema)) body: SendGiftInput) {
    return this.coins.sendGift(a.userId, body);
  }

  @Get('gifts/history')
  @ApiOperation({ summary: 'Gifts you received or sent' })
  giftHistory(
    @CurrentAuth() a: AuthContext,
    @Query(new ZodBody(giftHistoryQuerySchema)) q: GiftHistoryQuery,
  ) {
    return this.coins.giftHistory(a.userId, q);
  }
}
