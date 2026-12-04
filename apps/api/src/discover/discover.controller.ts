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
  type DiscoverQueryInput,
  type DiscoverSettingsInput,
  type MessageRequestInput,
  discoverQuerySchema,
  discoverSearchSchema,
  discoverSettingsSchema,
  friendRequestSchema,
  messageRequestSchema,
  peopleQuerySchema,
  requestBoxSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { DiscoverService } from './discover.service';
import { SocialService } from './social.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });
type Page = { cursor?: string; limit: number };
type Box = { box: 'incoming' | 'outgoing' };

@ApiTags('discover')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class DiscoverController {
  constructor(
    private readonly discover: DiscoverService,
    private readonly social: SocialService,
  ) {}

  @Get('discover')
  @limit(120, '1 minute')
  @ApiOperation({ summary: 'Browse people by section, mode, filters and sort (cursor paginated)' })
  feed(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(discoverQuerySchema)) query: DiscoverQueryInput,
  ) {
    return this.discover.feed(auth.userId, query);
  }

  @Get('discover/search')
  @limit(30, '1 minute')
  @ApiOperation({ summary: 'Search members by name or interest' })
  search(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(discoverSearchSchema)) query: { q: string } & Page,
  ) {
    return this.discover.search(auth.userId, query);
  }

  @Get('discover/visitors')
  @ApiOperation({ summary: 'People who viewed your profile in the last 30 days' })
  visitors(@CurrentAuth() auth: AuthContext) {
    return this.discover.visitors(auth.userId);
  }

  @Get('discover/settings')
  @ApiOperation({ summary: 'Discover mode, visit sharing and who can send you requests' })
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.discover.getSettings(auth.userId);
  }

  @Put('discover/settings')
  @ApiOperation({ summary: 'Update Discover settings' })
  updateSettings(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(discoverSettingsSchema)) body: DiscoverSettingsInput,
  ) {
    return this.discover.updateSettings(auth.userId, body);
  }

  @Get('discover/relationship/:userId')
  @ApiOperation({ summary: 'Follow, favourite, friendship and request state with a member' })
  relationship(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.social.relationship(auth.userId, userId);
  }

  /* ------------------------- follows and favourites ------------------------ */

  @Get('discover/following')
  @ApiOperation({ summary: 'People you follow' })
  following(@CurrentAuth() auth: AuthContext, @Query(new ZodBody(peopleQuerySchema)) query: Page) {
    return this.social.people(auth.userId, 'following', query);
  }

  @Get('discover/followers')
  @ApiOperation({ summary: 'People who follow you' })
  followers(@CurrentAuth() auth: AuthContext, @Query(new ZodBody(peopleQuerySchema)) query: Page) {
    return this.social.people(auth.userId, 'followers', query);
  }

  @Get('discover/favourites')
  @ApiOperation({ summary: 'Your private favourites' })
  favourites(@CurrentAuth() auth: AuthContext, @Query(new ZodBody(peopleQuerySchema)) query: Page) {
    return this.social.people(auth.userId, 'favourites', query);
  }

  @Get('discover/friends')
  @ApiOperation({ summary: 'Your friends' })
  friends(@CurrentAuth() auth: AuthContext, @Query(new ZodBody(peopleQuerySchema)) query: Page) {
    return this.social.people(auth.userId, 'friends', query);
  }

  @Put('discover/following/:userId')
  @HttpCode(204)
  @limit(120, '1 minute')
  @ApiOperation({ summary: 'Follow a member' })
  async follow(@CurrentAuth() auth: AuthContext, @Param('userId', new ParseUUIDPipe()) id: string) {
    await this.social.follow(auth.userId, id);
  }

  @Delete('discover/following/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Unfollow a member' })
  async unfollow(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.unfollow(auth.userId, id);
  }

  @Put('discover/favourites/:userId')
  @HttpCode(204)
  @limit(120, '1 minute')
  @ApiOperation({ summary: 'Add a member to your private favourites' })
  async favourite(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.favourite(auth.userId, id);
  }

  @Delete('discover/favourites/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a member from favourites' })
  async unfavourite(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.unfavourite(auth.userId, id);
  }

  @Delete('discover/friends/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a friend' })
  async unfriend(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.unfriend(auth.userId, id);
  }

  /* ----------------------------- friend requests --------------------------- */

  @Get('friend-requests')
  @ApiOperation({ summary: 'Pending friend requests (incoming or outgoing)' })
  friendRequests(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(requestBoxSchema)) query: Box,
  ) {
    return this.social.friendRequests(auth.userId, query.box);
  }

  @Post('friend-requests')
  @limit(60, '1 minute')
  @ApiOperation({ summary: 'Send a friend request (accepts theirs if they already asked)' })
  sendFriendRequest(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(friendRequestSchema)) body: { userId: string },
  ) {
    return this.social.sendFriendRequest(auth.userId, body.userId);
  }

  @Post('friend-requests/:id/accept')
  @HttpCode(204)
  @ApiOperation({ summary: 'Accept a friend request' })
  async friendAccept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondFriendRequest(auth.userId, id, 'accept');
  }

  @Post('friend-requests/:id/decline')
  @HttpCode(204)
  @ApiOperation({ summary: 'Decline a friend request' })
  async friendDecline(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondFriendRequest(auth.userId, id, 'decline');
  }

  @Post('friend-requests/:id/cancel')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a friend request you sent' })
  async friendCancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondFriendRequest(auth.userId, id, 'cancel');
  }

  /* ---------------------------- message requests --------------------------- */

  @Get('message-requests')
  @ApiOperation({ summary: 'Message requests (incoming pending, or ones you sent)' })
  messageRequests(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodBody(requestBoxSchema)) query: Box,
  ) {
    return this.social.messageRequests(auth.userId, query.box);
  }

  @Post('message-requests')
  @limit(30, '1 minute')
  @ApiOperation({ summary: 'Ask a member you have not matched with to start a conversation' })
  sendMessageRequest(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(messageRequestSchema)) body: MessageRequestInput,
  ) {
    return this.social.sendMessageRequest(auth.userId, body);
  }

  @Post('message-requests/:id/accept')
  @HttpCode(204)
  @ApiOperation({ summary: 'Accept a message request' })
  async messageAccept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondMessageRequest(auth.userId, id, 'accept');
  }

  @Post('message-requests/:id/decline')
  @HttpCode(204)
  @ApiOperation({ summary: 'Decline a message request' })
  async messageDecline(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondMessageRequest(auth.userId, id, 'decline');
  }

  @Post('message-requests/:id/cancel')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a message request you sent' })
  async messageCancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.social.respondMessageRequest(auth.userId, id, 'cancel');
  }
}
