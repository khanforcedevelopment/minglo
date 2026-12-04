import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type LiveCommentInput,
  type LiveCommentsQuery,
  type LiveGuestDecisionInput,
  type LiveLikesInput,
  type LiveListQuery,
  type LiveModerateInput,
  type LiveSettingsInput,
  type ReportMessageInput,
  type StartLiveInput,
  liveCommentSchema,
  liveCommentsQuerySchema,
  liveGuestDecisionSchema,
  liveLikesSchema,
  liveListQuerySchema,
  liveModerateSchema,
  liveSettingsSchema,
  reportLiveSchema,
  startLiveSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { LiveService } from './live.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });
const uuid = () => new ParseUUIDPipe();

@ApiTags('live')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1/live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get('availability')
  @ApiOperation({ summary: 'Whether you can watch or host, and why not' })
  availability(@CurrentAuth() a: AuthContext) {
    return this.live.availability(a.userId);
  }

  @Get()
  @ApiOperation({
    summary: 'Live now: `tab` popular (trending), new, nearby or following; `country`',
  })
  list(@CurrentAuth() a: AuthContext, @Query(new ZodBody(liveListQuerySchema)) q: LiveListQuery) {
    return this.live.list(a.userId, q);
  }

  @Post()
  @limit(20, '1 minute')
  @ApiOperation({ summary: 'Go live; returns your publisher token' })
  start(@CurrentAuth() a: AuthContext, @Body(new ZodBody(startLiveSchema)) body: StartLiveInput) {
    return this.live.start(a.userId, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One stream' })
  get(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.get(a.userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Host: turn comments on or off' })
  settings(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Body(new ZodBody(liveSettingsSchema)) body: LiveSettingsInput,
  ) {
    return this.live.settings(a.userId, id, body);
  }

  @Post(':id/join')
  @HttpCode(200)
  @ApiOperation({ summary: 'Watch a stream; returns a viewer (or guest/host) token' })
  join(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.join(a.userId, id);
  }

  @Post(':id/leave')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop watching' })
  leave(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.leave(a.userId, id);
  }

  @Post(':id/heartbeat')
  @HttpCode(200)
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Every 30 s while watching or hosting; returns counts and status' })
  heartbeat(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.heartbeat(a.userId, id);
  }

  @Post(':id/token')
  @HttpCode(200)
  @ApiOperation({ summary: 'Fresh RTC token (refused after removal)' })
  token(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.token(a.userId, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'Host: end the stream' })
  end(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.end(a.userId, id);
  }

  @Get(':id/comments')
  @ApiOperation({ summary: 'Recent comments, newest first' })
  comments(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Query(new ZodBody(liveCommentsQuerySchema)) q: LiveCommentsQuery,
  ) {
    return this.live.comments(a.userId, id, q);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Comment (limited per minute; contact details are refused)' })
  comment(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Body(new ZodBody(liveCommentSchema)) body: LiveCommentInput,
  ) {
    return this.live.comment(a.userId, id, body);
  }

  @Delete(':id/comments/:commentId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Host hides a comment, or you delete your own' })
  hideComment(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Param('commentId', uuid()) commentId: string,
  ) {
    return this.live.hideComment(a.userId, id, commentId);
  }

  @Post(':id/likes')
  @HttpCode(204)
  @ApiOperation({ summary: 'Send hearts (batched, up to 50 per call)' })
  like(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Body(new ZodBody(liveLikesSchema)) body: LiveLikesInput,
  ) {
    return this.live.like(a.userId, id, body.count);
  }

  @Put(':id/follow')
  @HttpCode(204)
  @ApiOperation({ summary: 'Follow the host' })
  follow(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.follow(a.userId, id, true);
  }

  @Delete(':id/follow')
  @HttpCode(204)
  @ApiOperation({ summary: 'Unfollow the host' })
  unfollow(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.follow(a.userId, id, false);
  }

  @Post(':id/guests')
  @ApiOperation({ summary: 'Ask the host to join on screen' })
  requestGuest(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.requestGuest(a.userId, id);
  }

  @Delete(':id/guests/me')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel your request or leave your guest seat' })
  leaveGuest(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.leaveGuest(a.userId, id);
  }

  @Get(':id/guests/requests')
  @ApiOperation({ summary: 'Host: pending guest requests' })
  guestRequests(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.guestRequests(a.userId, id);
  }

  @Post(':id/guests/requests/:requestId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Host: accept or decline a guest request' })
  decideGuest(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Param('requestId', uuid()) requestId: string,
    @Body(new ZodBody(liveGuestDecisionSchema)) body: LiveGuestDecisionInput,
  ) {
    return this.live.decideGuest(a.userId, id, requestId, body.accept);
  }

  @Delete(':id/guests/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Host: take a guest off screen' })
  removeGuest(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Param('userId', uuid()) userId: string,
  ) {
    return this.live.removeGuest(a.userId, id, userId);
  }

  @Get(':id/viewers')
  @ApiOperation({ summary: 'Host: who is watching (up to 200)' })
  viewers(@CurrentAuth() a: AuthContext, @Param('id', uuid()) id: string) {
    return this.live.viewers(a.userId, id);
  }

  @Post(':id/moderate')
  @HttpCode(204)
  @ApiOperation({ summary: 'Host: mute, unmute or remove a viewer' })
  moderate(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Body(new ZodBody(liveModerateSchema)) body: LiveModerateInput,
  ) {
    return this.live.moderate(a.userId, id, body);
  }

  @Post(':id/report')
  @ApiOperation({ summary: 'Report the stream; enough reports flag it for moderators' })
  report(
    @CurrentAuth() a: AuthContext,
    @Param('id', uuid()) id: string,
    @Body(new ZodBody(reportLiveSchema)) body: ReportMessageInput,
  ) {
    return this.live.report(a.userId, id, body);
  }
}
