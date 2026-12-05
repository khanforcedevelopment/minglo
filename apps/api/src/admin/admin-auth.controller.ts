import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AdminLoginInput,
  type AdminMfaInput,
  adminLoginSchema,
  adminMfaSchema,
} from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { ZodBody } from '../common/zod-validation.pipe';
import { type AdminContext, AdminAuthService } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission, adminToken } from './admin.guard';

const limit = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });
const meta = (req: FastifyRequest) => ({
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

/** Admin dashboard sign-in. Separate from member auth; there is no admin signup. */
@ApiTags('admin')
@Controller('v1/admin/auth')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Post('login')
  @HttpCode(200)
  @limit(10, '15 minutes')
  @ApiOperation({ summary: 'Admin password step; returns a short MFA-only session' })
  login(@Req() req: FastifyRequest, @Body(new ZodBody(adminLoginSchema)) body: AdminLoginInput) {
    return this.auth.login(body.email, body.password, meta(req));
  }

  @Post('mfa/setup')
  @HttpCode(200)
  @limit(10, '15 minutes')
  @ApiOperation({ summary: 'Start TOTP enrolment (first sign-in only)' })
  setup(@Req() req: FastifyRequest) {
    return this.auth.beginEnrollment(adminToken(req));
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @limit(10, '15 minutes')
  @ApiOperation({ summary: 'TOTP step; returns the active admin session' })
  verify(@Req() req: FastifyRequest, @Body(new ZodBody(adminMfaSchema)) body: AdminMfaInput) {
    return this.auth.verifyMfa(adminToken(req), body.code, meta(req));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest) {
    await this.auth.logout(adminToken(req));
  }

  @Get('me')
  @UseGuards(AdminGuard)
  @RequirePermission('dashboard:read')
  @ApiOperation({ summary: 'Signed-in admin, role and permissions' })
  me(@CurrentAdmin() admin: AdminContext) {
    return { id: admin.adminId, role: admin.role, permissions: admin.permissions };
  }
}
