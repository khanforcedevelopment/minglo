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
import { type AdminCoinAdjustInput, adminCoinAdjustSchema } from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { ZodBody } from '../common/zod-validation.pipe';
import type { AdminContext } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from './admin.guard';
import { AdminFinanceService } from './admin-finance.service';

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin/finance')
export class AdminFinanceController {
  constructor(private readonly finance: AdminFinanceService) {}

  @Get()
  @RequirePermission('finance:read')
  @ApiOperation({ summary: 'Coin purchases, gifts, open fraud flags and recent adjustments' })
  overview() {
    return this.finance.overview();
  }

  @Post('adjust')
  @HttpCode(200)
  @RequirePermission('finance:adjust')
  @ApiOperation({ summary: 'Audited coin adjustment (never below zero)' })
  adjust(
    @CurrentAdmin() a: AdminContext,
    @Body(new ZodBody(adminCoinAdjustSchema)) body: AdminCoinAdjustInput,
    @Req() req: FastifyRequest,
  ) {
    return this.finance.adjust(a.adminId, body, req.ip);
  }

  @Post('flags/:id/resolve')
  @HttpCode(204)
  @RequirePermission('finance:adjust')
  async resolve(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.finance.resolveFlag(a.adminId, id, req.ip);
  }
}
