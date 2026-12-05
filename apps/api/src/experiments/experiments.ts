import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Pool } from '@minglo/database';
import { type ExperimentCreateInput, experimentCreateSchema } from '@minglo/validation';
import type { FastifyRequest } from 'fastify';
import { AdminModule } from '../admin/admin.module';
import { type AdminContext, AdminAuthService } from '../admin/admin-auth.service';
import { AdminGuard, CurrentAdmin, RequirePermission } from '../admin/admin.guard';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { AuthModule } from '../auth/auth.module';
import { AppError, Errors } from '../common/app-error';
import { ZodBody } from '../common/zod-validation.pipe';
import { PG_POOL } from '../infra/tokens';
import { FeaturesService } from '../profiles/features.service';
import { ProfilesModule } from '../profiles/profiles.module';
import { type Variant, assignVariant } from './assign';

interface ExperimentRow {
  key: string;
  variants: Variant[];
  traffic: number;
}

const notFound = () => new AppError(404, 'NOT_FOUND', 'Experiment not found.');

@Injectable()
export class ExperimentsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly features: FeaturesService,
    private readonly auth: AdminAuthService,
  ) {}

  /** Variants for every running experiment. Off: an empty map, so the app uses its defaults. */
  async assignments(userId: string): Promise<Record<string, string>> {
    if (!(await this.features.enabled('analytics.experiments'))) return {};
    const { rows } = await this.pool.query<ExperimentRow>(
      `SELECT key, variants, traffic FROM experiments WHERE status = 'running'`,
    );
    return Object.fromEntries(
      rows.map((e) => [e.key, assignVariant(e.key, userId, e.variants, e.traffic).variant]),
    );
  }

  /** The app calls this when the member actually sees the variant; recorded once. */
  async expose(userId: string, key: string): Promise<{ variant: string; recorded: boolean }> {
    await this.features.require('analytics.experiments');
    const { rows } = await this.pool.query<ExperimentRow & { synthetic: boolean }>(
      `SELECT e.key, e.variants, e.traffic, u.is_synthetic AS synthetic
         FROM experiments e, users u WHERE e.key = $1 AND e.status = 'running' AND u.id = $2`,
      [key, userId],
    );
    const e = rows[0];
    if (!e) throw notFound();
    const a = assignVariant(e.key, userId, e.variants, e.traffic);
    if (!a.inExperiment || e.synthetic) return { variant: a.variant, recorded: false };
    await this.pool.query(
      `INSERT INTO experiment_exposures (experiment_key, user_id, variant) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [key, userId, a.variant],
    );
    return { variant: a.variant, recorded: true };
  }

  async list() {
    const { rows } = await this.pool.query(
      `SELECT e.key, e.description, e.variants, e.traffic, e.status, e.started_at AS "startedAt",
              e.stopped_at AS "stoppedAt",
              coalesce((SELECT jsonb_object_agg(variant, n) FROM (
                 SELECT variant, count(*)::int AS n FROM experiment_exposures x
                  WHERE x.experiment_key = e.key GROUP BY variant) c), '{}') AS exposures
         FROM experiments e ORDER BY e.created_at DESC`,
    );
    return { items: rows };
  }

  async create(adminId: string, i: ExperimentCreateInput, ip: string) {
    const { rowCount } = await this.pool.query(
      `INSERT INTO experiments (key, description, variants, traffic, created_by)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (key) DO NOTHING`,
      [i.key, i.description, JSON.stringify(i.variants), i.traffic, adminId],
    );
    if (!rowCount)
      throw Errors.conflict('EXPERIMENT_EXISTS', 'An experiment with this key exists.');
    await this.auth.audit(adminId, 'experiment.created', ip, { type: 'experiment', id: i.key });
  }

  /** draft → running → stopped. A stopped experiment is never restarted (results stay clean). */
  async setStatus(adminId: string, key: string, status: 'running' | 'stopped', ip: string) {
    const from = status === 'running' ? 'draft' : 'running';
    const { rowCount } = await this.pool.query(
      `UPDATE experiments SET status = $2,
              started_at = CASE WHEN $2 = 'running' THEN now() ELSE started_at END,
              stopped_at = CASE WHEN $2 = 'stopped' THEN now() ELSE stopped_at END
        WHERE key = $1 AND status = $3`,
      [key, status, from],
    );
    if (!rowCount)
      throw Errors.conflict(
        'EXPERIMENT_STATE',
        `Only a ${from} experiment can be ${status === 'running' ? 'started' : 'stopped'}.`,
      );
    await this.auth.audit(
      adminId,
      `experiment.${status === 'running' ? 'started' : 'stopped'}`,
      ip,
      { type: 'experiment', id: key },
    );
  }
}

@ApiTags('experiments')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1/experiments')
export class ExperimentsController {
  constructor(private readonly experiments: ExperimentsService) {}

  @Get()
  @ApiOperation({ summary: 'Your variant in each running experiment' })
  async assignments(@CurrentAuth() a: AuthContext) {
    return { assignments: await this.experiments.assignments(a.userId) };
  }

  @Post(':key/exposure')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record that you saw your variant (once)' })
  expose(@CurrentAuth() a: AuthContext, @Param('key') key: string) {
    return this.experiments.expose(a.userId, key);
  }
}

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin/experiments')
export class AdminExperimentsController {
  constructor(private readonly experiments: ExperimentsService) {}

  @Get()
  @RequirePermission('experiments:manage')
  @ApiOperation({ summary: 'Experiments with exposure counts per variant' })
  list() {
    return this.experiments.list();
  }

  @Post()
  @HttpCode(204)
  @RequirePermission('experiments:manage')
  async create(
    @CurrentAdmin() a: AdminContext,
    @Body(new ZodBody(experimentCreateSchema)) b: ExperimentCreateInput,
    @Req() req: FastifyRequest,
  ) {
    await this.experiments.create(a.adminId, b, req.ip);
  }

  @Post(':key/start')
  @HttpCode(204)
  @RequirePermission('experiments:manage')
  async start(
    @CurrentAdmin() a: AdminContext,
    @Param('key') key: string,
    @Req() req: FastifyRequest,
  ) {
    await this.experiments.setStatus(a.adminId, key, 'running', req.ip);
  }

  @Post(':key/stop')
  @HttpCode(204)
  @RequirePermission('experiments:manage')
  async stop(
    @CurrentAdmin() a: AdminContext,
    @Param('key') key: string,
    @Req() req: FastifyRequest,
  ) {
    await this.experiments.setStatus(a.adminId, key, 'stopped', req.ip);
  }
}

@Module({
  imports: [AuthModule, ProfilesModule, AdminModule],
  controllers: [ExperimentsController, AdminExperimentsController],
  providers: [ExperimentsService],
})
export class ExperimentsModule {}
