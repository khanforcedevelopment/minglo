import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CallListQuery,
  type EndCallInput,
  type ReportMessageInput,
  type StartCallInput,
  callListQuerySchema,
  endCallSchema,
  reportCallSchema,
  startCallSchema,
} from '@minglo/validation';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { CallsService } from './calls.service';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('calls')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1/calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get('availability')
  @ApiOperation({ summary: 'Whether audio and video calls are offered to you, and why not' })
  availability(@CurrentAuth() a: AuthContext) {
    return this.calls.availability(a.userId);
  }

  @Get()
  @ApiOperation({ summary: 'Call history, newest first; `missed=true` for missed calls' })
  list(@CurrentAuth() a: AuthContext, @Query(new ZodBody(callListQuerySchema)) q: CallListQuery) {
    return this.calls.list(a.userId, q);
  }

  @Post()
  @limit(60, '1 minute')
  @ApiOperation({ summary: 'Start ringing the other person; returns your RTC token' })
  start(@CurrentAuth() a: AuthContext, @Body(new ZodBody(startCallSchema)) body: StartCallInput) {
    return this.calls.start(a.userId, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One call' })
  get(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calls.get(a.userId, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an incoming call (callee only); returns your RTC token' })
  accept(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calls.accept(a.userId, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline, cancel or hang up' })
  end(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(endCallSchema)) body: EndCallInput,
  ) {
    return this.calls.end(a.userId, id, body);
  }

  @Post(':id/token')
  @HttpCode(200)
  @limit(30, '1 minute')
  @ApiOperation({ summary: 'Renew the short-lived RTC token for a live call' })
  token(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calls.renewToken(a.userId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a finished call from your history' })
  async hide(@CurrentAuth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.calls.hide(a.userId, id);
  }

  @Post(':id/report')
  @limit(10, '1 minute')
  @ApiOperation({ summary: 'Report the other person in a call; optionally block them' })
  report(
    @CurrentAuth() a: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodBody(reportCallSchema)) body: ReportMessageInput,
  ) {
    return this.calls.report(a.userId, id, body);
  }
}
