import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Pool } from '@minglo/database';
import { type AdminAnnouncementInput, adminAnnouncementSchema } from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../common/app-error';
import { ZodBody } from '../common/zod-validation.pipe';
import { PG_POOL } from '../infra/tokens';
import { type AdminContext, AdminAuthService } from './admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from './admin.guard';

/** Announcements and campaigns, plus referral results for review. */
@Injectable()
export class AdminMarketingService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly auth: AdminAuthService,
  ) {}

  async overview() {
    const [ann, refs] = await Promise.all([
      this.pool.query(
        `SELECT id, kind, title, body, action_path AS "actionPath", audience, locale, countries, priority,
                starts_at AS "startsAt", ends_at AS "endsAt", is_active AS "isActive",
                (SELECT count(*)::int FROM announcement_dismissals d WHERE d.announcement_id = a.id) AS dismissals
           FROM announcements a ORDER BY created_at DESC LIMIT 50`,
      ),
      this.pool.query(
        `SELECT status, coalesce(reject_reason, '') AS reason, count(*)::int AS n
           FROM referrals WHERE created_at > now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1, 2`,
      ),
    ]);
    return { announcements: ann.rows, referrals30d: refs.rows };
  }

  async create(adminId: string, i: AdminAnnouncementInput, ip: string) {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO announcements (kind, title, body, action_path, action_label, audience, locale, countries, priority, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10::int IS NULL THEN NULL ELSE now() + make_interval(days => $10::int) END)
       RETURNING id`,
      [
        i.kind,
        i.title,
        i.body,
        i.actionPath ?? null,
        i.actionLabel ?? null,
        i.audience,
        i.locale ?? null,
        i.countries,
        i.priority,
        i.days ?? null,
      ],
    );
    await this.auth.audit(
      adminId,
      'announcement.created',
      ip,
      { type: 'announcement', id: rows[0]!.id },
      { title: i.title },
    );
    return { id: rows[0]!.id };
  }

  async deactivate(adminId: string, id: string, ip: string) {
    const { rowCount } = await this.pool.query(
      'UPDATE announcements SET is_active = false WHERE id = $1 AND is_active',
      [id],
    );
    if (!rowCount) throw new AppError(404, 'NOT_FOUND', 'Not found.');
    await this.auth.audit(adminId, 'announcement.stopped', ip, { type: 'announcement', id });
  }
}

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin/marketing')
export class AdminMarketingController {
  constructor(private readonly marketing: AdminMarketingService) {}

  @Get()
  @RequirePermission('marketing:manage')
  @ApiOperation({ summary: 'Announcements and referral results (30 days)' })
  overview() {
    return this.marketing.overview();
  }

  @Post('announcements')
  @RequirePermission('marketing:manage')
  @ApiOperation({ summary: 'Publish an announcement or campaign (in-app links only)' })
  create(
    @CurrentAdmin() a: AdminContext,
    @Body(new ZodBody(adminAnnouncementSchema)) body: AdminAnnouncementInput,
    @Req() req: FastifyRequest,
  ) {
    return this.marketing.create(a.adminId, body, req.ip);
  }

  @Post('announcements/:id/stop')
  @HttpCode(204)
  @RequirePermission('marketing:manage')
  async stop(
    @CurrentAdmin() a: AdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ) {
    await this.marketing.deactivate(a.adminId, id, req.ip);
  }
}
