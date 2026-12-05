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
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminCreateInput,
  type AdminPasswordChangeInput,
  adminCreateSchema,
  adminPasswordChangeSchema,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { ZodBody } from '../common/zod-validation.pipe';
import type { AdminContext } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from './admin.guard';
import { AdminStaffService } from './admin-staff.service';

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin')
export class AdminStaffController {
  constructor(private readonly staff: AdminStaffService) {}

  @Get('admins')
  @RequirePermission('admins:manage')
  @ApiOperation({ summary: 'Admin accounts' })
  list() {
    return this.staff.list();
  }

  @Post('admins')
  @RequirePermission('admins:manage')
  @ApiOperation({ summary: 'Create an admin; returns a one-time password' })
  create(
    @CurrentAdmin() a: AdminContext,
    @Body(new ZodBody(adminCreateSchema)) body: AdminCreateInput,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.create(a.adminId, body, req.ip);
  }

  @Post('admins/:id/disable')
  @HttpCode(204)
  @RequirePermission('admins:manage')
  async disable(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.staff.setStatus(a.adminId, id, 'disabled', req.ip);
  }

  @Post('admins/:id/enable')
  @HttpCode(204)
  @RequirePermission('admins:manage')
  async enable(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.staff.setStatus(a.adminId, id, 'active', req.ip);
  }

  @Post('admins/:id/reset-mfa')
  @HttpCode(204)
  @RequirePermission('admins:manage')
  async resetMfa(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.staff.resetMfa(a.adminId, id, req.ip);
  }

  @Post('auth/password')
  @HttpCode(204)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '15 minutes' } })
  @RequirePermission('dashboard:read')
  @ApiOperation({ summary: 'Change your own password (ends your other sessions)' })
  async password(
    @CurrentAdmin() a: AdminContext,
    @Body(new ZodBody(adminPasswordChangeSchema)) body: AdminPasswordChangeInput,
    @Req() req: FastifyRequest,
  ) {
    await this.staff.changeOwnPassword(
      a.adminId,
      a.sessionId,
      body.currentPassword,
      body.newPassword,
      req.ip,
    );
  }
}
