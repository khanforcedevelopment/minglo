import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminFlagUpdateInput,
  type AdminReportDecisionInput,
  type AdminSuspendInput,
  type AdminUserSearchInput,
  adminFlagUpdateSchema,
  adminReportDecisionSchema,
  adminSuspendSchema,
  adminUserSearchSchema,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { Errors } from '../common/app-error';
import { ZodBody } from '../common/zod-validation.pipe';
import type { AdminContext } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from './admin.guard';
import { AdminService } from './admin.service';

/** Dashboard API. `Authorization: Admin <token>`; each route checks one permission. */
@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('dashboard')
  @RequirePermission('dashboard:read')
  @ApiOperation({ summary: 'Aggregated platform counts' })
  dashboard() {
    return this.admin.dashboard();
  }

  @Get('users')
  @RequirePermission('users:read')
  @ApiOperation({ summary: 'Search members by id, email or name prefix' })
  users(@Query(new ZodBody(adminUserSearchSchema)) q: AdminUserSearchInput) {
    return this.admin.searchUsers(q);
  }

  @Get('users/:id')
  @RequirePermission('users:read')
  @ApiOperation({ summary: 'Member details (audited)' })
  user(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    return this.admin.user(a.adminId, id, req.ip);
  }

  @Post('users/:id/suspend')
  @HttpCode(204)
  @RequirePermission('users:suspend')
  @ApiOperation({ summary: 'Suspend for N days, or ban (needs users:ban)' })
  async suspend(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminSuspendSchema)) body: AdminSuspendInput,
    @Req() req: FastifyRequest,
  ) {
    if (body.kind === 'ban' && !a.permissions.includes('users:ban')) {
      throw Errors.forbidden('ADMIN_FORBIDDEN', 'Your role cannot do this.', {
        permission: 'users:ban',
      });
    }
    await this.admin.suspend(a.adminId, id, body, req.ip);
  }

  @Post('users/:id/restore')
  @HttpCode(204)
  @RequirePermission('users:suspend')
  @ApiOperation({ summary: 'Lift a suspension or ban' })
  async restore(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.admin.unsuspend(a.adminId, id, req.ip);
  }

  @Get('reports')
  @RequirePermission('reports:review')
  @ApiOperation({ summary: 'Open and in-review member reports, oldest first' })
  reports(@Query('cursor') cursor?: string) {
    return this.admin.reports(cursor);
  }

  @Post('reports/:id')
  @HttpCode(204)
  @RequirePermission('reports:review')
  @ApiOperation({ summary: 'Mark a report reviewing, actioned or dismissed' })
  async decide(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(adminReportDecisionSchema)) body: AdminReportDecisionInput,
    @Req() req: FastifyRequest,
  ) {
    await this.admin.decideReport(a.adminId, id, body.status, req.ip);
  }

  @Get('config')
  @RequirePermission('config:read')
  @ApiOperation({ summary: 'Feature flags and app settings' })
  config() {
    return this.admin.config();
  }

  @Patch('config/flags/:key')
  @HttpCode(204)
  @RequirePermission('config:write')
  @ApiOperation({ summary: 'Turn a feature flag on or off, or set its countries (logged)' })
  async updateFlag(
    @CurrentAdmin() a: AdminContext,
    @Param('key') key: string,
    @Body(new ZodBody(adminFlagUpdateSchema)) body: AdminFlagUpdateInput,
    @Req() req: FastifyRequest,
  ) {
    await this.admin.updateFlag(a.adminId, key, body, req.ip);
  }

  @Get('audit')
  @RequirePermission('audit:read')
  @ApiOperation({ summary: 'Admin audit log, newest first' })
  audit(@Query('cursor') cursor?: string) {
    return this.admin.auditLog(cursor);
  }
}
