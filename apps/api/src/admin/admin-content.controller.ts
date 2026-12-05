import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminContentDecisionInput,
  type AdminLiveTerminateInput,
  adminContentDecisionSchema,
  adminLiveTerminateSchema,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { ZodBody } from '../common/zod-validation.pipe';
import type { AdminContext } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from './admin.guard';
import { AdminContentService } from './admin-content.service';

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin/content')
export class AdminContentController {
  constructor(private readonly content: AdminContentService) {}

  @Get('queue')
  @RequirePermission('content:moderate')
  @ApiOperation({ summary: 'Pending photos, verification selfies and held-back posts' })
  queue() {
    return this.content.queue();
  }

  @Post('photos/:id')
  @HttpCode(204)
  @RequirePermission('content:moderate')
  async photo(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminContentDecisionSchema)) b: AdminContentDecisionInput,
    @Req() req: FastifyRequest,
  ) {
    await this.content.decidePhoto(a.adminId, id, b.approved, b.reason, req.ip);
  }

  @Post('verifications/:id')
  @HttpCode(204)
  @RequirePermission('verification:review')
  async verification(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminContentDecisionSchema)) b: AdminContentDecisionInput,
    @Req() req: FastifyRequest,
  ) {
    await this.content.decideVerification(a.adminId, id, b.approved, b.reason, req.ip);
  }

  @Post('posts/:id')
  @HttpCode(204)
  @RequirePermission('content:moderate')
  async post(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminContentDecisionSchema)) b: AdminContentDecisionInput,
    @Req() req: FastifyRequest,
  ) {
    await this.content.decidePost(a.adminId, id, b.approved, b.reason, req.ip);
  }

  @Get('live')
  @RequirePermission('content:moderate')
  @ApiOperation({ summary: 'Live streams now, flagged first' })
  live() {
    return this.content.live();
  }

  @Post('live/:id/terminate')
  @HttpCode(204)
  @RequirePermission('live:terminate')
  @ApiOperation({ summary: 'Emergency stop of a live stream (logged)' })
  async terminate(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminLiveTerminateSchema)) b: AdminLiveTerminateInput,
    @Req() req: FastifyRequest,
  ) {
    await this.content.terminate(a.adminId, id, b.reason, req.ip);
  }
}
