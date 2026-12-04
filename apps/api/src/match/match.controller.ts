import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type MatchFiltersInput,
  type ReportUserInput,
  type SwipeInput,
  blockUserSchema,
  cursorPaginationSchema,
  matchCandidatesQuerySchema,
  matchFiltersSchema,
  reportUserSchema,
  swipeSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { MatchService } from './match.service';
import { SafetyService } from './safety.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('match')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class MatchController {
  constructor(
    private readonly match: MatchService,
    private readonly safety: SafetyService,
  ) {}

  @Get('match/candidates')
  @ApiOperation({ summary: 'Recommended profiles to swipe (cursor paginated)' })
  candidates(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(matchCandidatesQuerySchema)) query: { cursor?: string; limit: number },
  ) {
    return this.match.candidates(auth.userId, query);
  }

  @Post('match/swipes')
  @HttpCode(200)
  @limit(300, '1 minute')
  @ApiOperation({ summary: 'Like, pass or Super Like a profile; returns a match when mutual' })
  swipe(@CurrentAuth() auth: AuthContext, @Body(new ZodBody(swipeSchema)) body: SwipeInput) {
    return this.match.swipe(auth.userId, body);
  }

  @Post('match/rewind')
  @HttpCode(200)
  @ApiOperation({ summary: 'Undo the last swipe (paid plans)' })
  rewind(@CurrentAuth() auth: AuthContext) {
    return this.match.rewind(auth.userId);
  }

  @Post('match/boost')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start a profile boost (plans with boosts)' })
  boost(@CurrentAuth() auth: AuthContext) {
    return this.match.boost(auth.userId);
  }

  @Get('match/quota')
  @ApiOperation({ summary: 'Remaining likes, Super Likes, boosts and plan features' })
  quota(@CurrentAuth() auth: AuthContext) {
    return this.match.quota(auth.userId);
  }

  @Get('match/filters')
  filters(@CurrentAuth() auth: AuthContext) {
    return this.match.filters(auth.userId);
  }

  @Put('match/filters')
  @ApiOperation({ summary: 'Save discovery filters (advanced filters apply on paid plans)' })
  updateFilters(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(matchFiltersSchema)) body: MatchFiltersInput,
  ) {
    return this.match.updateFilters(auth.userId, body);
  }

  @Get('match/matches')
  @ApiOperation({ summary: 'Your matches, newest first (cursor paginated)' })
  matches(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(cursorPaginationSchema)) query: { cursor?: string; limit: number },
  ) {
    return this.match.matches(auth.userId, query);
  }

  @Delete('match/matches/:id')
  @HttpCode(204)
  async unmatch(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.match.unmatch(auth.userId, id);
  }

  @Get('match/likes')
  @ApiOperation({ summary: 'How many people liked you (and who, on plans that include it)' })
  likes(@CurrentAuth() auth: AuthContext) {
    return this.match.likesReceived(auth.userId);
  }

  /* ------------------------------ safety ------------------------------ */

  @Get('blocks')
  blocked(@CurrentAuth() auth: AuthContext) {
    return this.safety.listBlocked(auth.userId);
  }

  @Post('blocks')
  @HttpCode(204)
  @limit(60, '1 hour')
  @ApiOperation({ summary: 'Block someone everywhere (also ends a match)' })
  async block(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(blockUserSchema)) body: { userId: string },
  ) {
    await this.safety.block(auth.userId, body.userId);
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  async unblock(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.safety.unblock(auth.userId, userId);
  }

  @Post('reports')
  @ApiOperation({ summary: 'Report a member to the moderation team' })
  report(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(reportUserSchema)) body: ReportUserInput,
  ) {
    return this.safety.report(auth.userId, body);
  }
}
