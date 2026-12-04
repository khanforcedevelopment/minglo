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
  type ConversationListQuery,
  type ConversationSettingsInput,
  type MessageListQuery,
  type MessageReactionEmoji,
  type PushTokenInput,
  type ReceiptsInput,
  type ReportMessageInput,
  type SendMessageInput,
  conversationListQuerySchema,
  conversationSettingsSchema,
  messageListQuerySchema,
  messageReactionSchema,
  messagingSettingsSchema,
  openConversationSchema,
  removePushTokenSchema,
  pushTokenSchema,
  receiptsSchema,
  reportMessageSchema,
  sendMessageSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { MessagingService } from './messaging.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('messaging')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('conversations')
  @ApiOperation({ summary: 'Inbox, newest activity first; `archived`, `q` search' })
  list(
    @CurrentAuth() a: AuthContext,
    @Query(new ZodBody(conversationListQuerySchema)) q: ConversationListQuery,
  ) {
    return this.messaging.list(a.userId, q);
  }

  @Post('conversations')
  @limit(60, '1 minute')
  @ApiOperation({
    summary: 'Open (or get) the conversation with a match, friend or accepted request',
  })
  open(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(openConversationSchema)) body: { userId: string },
  ) {
    return this.messaging.open(a.userId, body.userId);
  }

  @Get('conversations/unread')
  @ApiOperation({ summary: 'Unread totals for the badge' })
  unread(@CurrentAuth() a: AuthContext) {
    return this.messaging.unreadTotal(a.userId);
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'One conversation' })
  get(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.messaging.get(a.userId, id);
  }

  @Patch('conversations/:id')
  @ApiOperation({ summary: 'Archive or mute' })
  settings(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(conversationSettingsSchema)) body: ConversationSettingsInput,
  ) {
    return this.messaging.updateSettings(a.userId, id, body);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete the conversation for yourself' })
  async clear(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.messaging.clear(a.userId, id);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'History (`before`) or sync after reconnecting (`after`), by sequence' })
  messages(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodBody(messageListQuerySchema)) q: MessageListQuery,
  ) {
    return this.messaging.messages(a.userId, id, q);
  }

  @Post('conversations/:id/messages')
  @limit(120, '1 minute')
  @ApiOperation({ summary: 'Send; `clientId` makes retries safe' })
  send(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(sendMessageSchema)) body: SendMessageInput,
  ) {
    return this.messaging.send(a.userId, id, body);
  }

  @Put('conversations/:id/receipts')
  @limit(600, '1 minute')
  @ApiOperation({ summary: 'Mark delivered / read up to a sequence number' })
  receipts(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(receiptsSchema)) body: ReceiptsInput,
  ) {
    return this.messaging.receipts(a.userId, id, body);
  }

  @Delete('messages/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Unsend your message for everyone' })
  async unsend(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.messaging.unsend(a.userId, id);
  }

  @Put('messages/:id/reaction')
  @limit(120, '1 minute')
  @ApiOperation({ summary: 'React to a message' })
  react(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(messageReactionSchema)) body: { emoji: MessageReactionEmoji },
  ) {
    return this.messaging.react(a.userId, id, body.emoji);
  }

  @Delete('messages/:id/reaction')
  @ApiOperation({ summary: 'Remove your reaction' })
  unreact(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.messaging.react(a.userId, id, null);
  }

  @Post('messages/:id/report')
  @ApiOperation({ summary: 'Report a message (optionally block the sender)' })
  report(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(reportMessageSchema)) body: ReportMessageInput,
  ) {
    return this.messaging.report(a.userId, id, body);
  }

  @Get('messaging/settings')
  @ApiOperation({ summary: 'Read receipts setting' })
  getSettings(@CurrentAuth() a: AuthContext) {
    return this.messaging.messagingSettings(a.userId);
  }

  @Put('messaging/settings')
  @ApiOperation({ summary: 'Turn read receipts on or off (reciprocal)' })
  putSettings(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(messagingSettingsSchema)) body: { readReceipts: boolean },
  ) {
    return this.messaging.setMessagingSettings(a.userId, body.readReceipts);
  }

  @Put('push-tokens')
  @HttpCode(204)
  @limit(20, '1 minute')
  @ApiOperation({ summary: 'Register this device for push notifications' })
  async addToken(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(pushTokenSchema)) body: PushTokenInput,
  ) {
    await this.messaging.registerPushToken(a.userId, body);
  }

  @Delete('push-tokens')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop push notifications on this device' })
  async removeToken(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodBody(removePushTokenSchema)) body: { token: string },
  ) {
    await this.messaging.removePushToken(a.userId, body.token);
  }
}
