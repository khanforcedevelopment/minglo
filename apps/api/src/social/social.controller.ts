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
  type CommentInput,
  type CreatePostInput,
  type ReportPostInput,
  type SharePostInput,
  type UpdatePostInput,
  commentSchema,
  createPostSchema,
  peopleQuerySchema,
  reactSchema,
  reportPostSchema,
  sharePostSchema,
  socialSettingsSchema,
  updatePostSchema,
} from '@minglo/validation';
import type { ReactionKind } from '@minglo/types';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { AppError } from '../common/app-error';
import { ZodBody } from '../common/zod-validation.pipe';
import { FeedService } from './feed.service';
import { PostsService } from './posts.service';
import { RewardsService } from './rewards.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });
type Page = { cursor?: string; limit: number };

const slugParam = (v: string) => {
  if (!/^[a-z0-9_]{1,50}$/i.test(v)) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return v.toLowerCase();
};

@ApiTags('social')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class SocialController {
  constructor(
    private readonly posts: PostsService,
    private readonly feed: FeedService,
    private readonly rewards: RewardsService,
  ) {}

  /* ---------------------------------- feeds -------------------------------- */

  @Get('feed')
  @ApiOperation({ summary: 'Home feed: people you follow, friends, your communities and you' })
  home(@CurrentAuth() a: AuthContext, @Query(new ZodBody(peopleQuerySchema)) q: Page) {
    return this.feed.home(a.userId, q);
  }

  @Get('feed/trending')
  @ApiOperation({ summary: 'Trending public posts from the last 48 hours' })
  trending(@CurrentAuth() a: AuthContext, @Query(new ZodBody(peopleQuerySchema)) q: Page) {
    return this.feed.trending(a.userId, q);
  }

  @Get('hashtags/trending')
  @ApiOperation({ summary: 'Most used hashtags in the last 48 hours' })
  trendingTags() {
    return this.feed.trendingHashtags();
  }

  @Get('hashtags/:tag/posts')
  @ApiOperation({ summary: 'Posts with a hashtag' })
  hashtag(
    @CurrentAuth() a: AuthContext,
    @Param('tag') tag: string,
    @Query(new ZodBody(peopleQuerySchema)) q: Page,
  ) {
    return this.feed.hashtag(a.userId, slugParam(tag), q);
  }

  @Get('communities')
  @ApiOperation({ summary: 'Interest communities, yours first' })
  communities(@CurrentAuth() a: AuthContext) {
    return this.feed.communities(a.userId);
  }

  @Put('communities/:slug/membership')
  @ApiOperation({ summary: 'Join a community' })
  join(@CurrentAuth() a: AuthContext, @Param('slug') slug: string) {
    return this.feed.join(a.userId, slugParam(slug));
  }

  @Delete('communities/:slug/membership')
  @ApiOperation({ summary: 'Leave a community' })
  leave(@CurrentAuth() a: AuthContext, @Param('slug') slug: string) {
    return this.feed.leave(a.userId, slugParam(slug));
  }

  @Get('communities/:slug/posts')
  @ApiOperation({ summary: 'Posts in a community' })
  communityPosts(
    @CurrentAuth() a: AuthContext,
    @Param('slug') slug: string,
    @Query(new ZodBody(peopleQuerySchema)) q: Page,
  ) {
    return this.feed.communityPosts(a.userId, slugParam(slug), q);
  }

  @Get('users/:userId/posts')
  @ApiOperation({ summary: "A member's posts you are allowed to see" })
  byAuthor(
    @CurrentAuth() a: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Query(new ZodBody(peopleQuerySchema)) q: Page,
  ) {
    return this.posts.byAuthor(a.userId, userId, q);
  }

  @Get('saved-posts')
  @ApiOperation({ summary: 'Your saved posts' })
  saved(@CurrentAuth() a: AuthContext, @Query(new ZodBody(peopleQuerySchema)) q: Page) {
    return this.posts.saved(a.userId, q);
  }

  /* ---------------------------------- posts -------------------------------- */

  @Post('posts')
  @limit(30, '1 minute')
  @ApiOperation({ summary: 'Create a text, photo (up to 10) or short video post' })
  create(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(createPostSchema)) body: CreatePostInput,
  ) {
    return this.posts.create(a.userId, body);
  }

  @Get('posts/:id')
  @ApiOperation({ summary: 'One post' })
  get(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.posts.getOne(a.userId, id);
  }

  @Patch('posts/:id')
  @ApiOperation({ summary: 'Edit your post text or visibility' })
  update(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(updatePostSchema)) body: UpdatePostInput,
  ) {
    return this.posts.update(a.userId, id, body);
  }

  @Delete('posts/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete your post' })
  async remove(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.posts.remove(a.userId, id);
  }

  @Post('posts/:id/share')
  @limit(30, '1 minute')
  @ApiOperation({ summary: "Share someone's public post" })
  share(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(sharePostSchema)) body: SharePostInput,
  ) {
    return this.posts.share(a.userId, id, body);
  }

  @Put('posts/:id/reaction')
  @limit(300, '1 minute')
  @ApiOperation({ summary: 'Like or react to a post' })
  react(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(reactSchema)) body: { reaction: ReactionKind },
  ) {
    return this.posts.react(a.userId, id, body.reaction);
  }

  @Delete('posts/:id/reaction')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove your reaction' })
  async unreact(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.posts.unreact(a.userId, id);
  }

  @Put('posts/:id/saved')
  @HttpCode(204)
  @ApiOperation({ summary: 'Save a post' })
  async save(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.posts.save(a.userId, id);
  }

  @Delete('posts/:id/saved')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a saved post' })
  async unsave(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.posts.unsave(a.userId, id);
  }

  @Post('posts/:id/report')
  @ApiOperation({ summary: 'Report a post' })
  report(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(reportPostSchema)) body: ReportPostInput,
  ) {
    return this.posts.report(a.userId, id, body);
  }

  @Get('posts/:id/comments')
  @ApiOperation({ summary: 'Comments, oldest first' })
  comments(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodBody(peopleQuerySchema)) q: Page,
  ) {
    return this.posts.comments(a.userId, id, q);
  }

  @Post('posts/:id/comments')
  @limit(60, '1 minute')
  @ApiOperation({ summary: 'Comment, or reply to a comment' })
  comment(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(commentSchema)) body: CommentInput,
  ) {
    return this.posts.comment(a.userId, id, body);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete your comment, or a comment on your post' })
  async deleteComment(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.posts.deleteComment(a.userId, id);
  }

  /* --------------------------------- rewards ------------------------------- */

  @Get('rewards')
  @ApiOperation({ summary: 'Points, streak, achievements and ranking opt-in' })
  rewardsSummary(@CurrentAuth() a: AuthContext) {
    return this.rewards.summary(a.userId);
  }

  @Post('rewards/check-in')
  @ApiOperation({ summary: 'Daily check-in (flag rewards.dailyCheckIn)' })
  checkIn(@CurrentAuth() a: AuthContext) {
    return this.rewards.checkIn(a.userId);
  }

  @Put('rewards/settings')
  @ApiOperation({ summary: 'Opt in or out of popularity rankings' })
  rewardSettings(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(socialSettingsSchema)) body: { showInRankings: boolean },
  ) {
    return this.rewards.updateSettings(a.userId, body.showInRankings);
  }

  @Get('rankings')
  @ApiOperation({ summary: 'Weekly popularity among members who opted in (flag social.rankings)' })
  rankings(@CurrentAuth() a: AuthContext) {
    return this.rewards.rankings(a.userId);
  }
}
