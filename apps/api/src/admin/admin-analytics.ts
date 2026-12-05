import { Controller, Get, Inject, Injectable, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Pool } from '@minglo/database';
import { PG_POOL } from '../infra/tokens';
import { AdminGuard, RequirePermission } from './admin.guard';

const FUNNEL = [
  'app.opened',
  'onboarding.started',
  'onboarding.completed',
  'signup.method_selected',
  'signup.completed',
  'profile.photo_added',
] as const;

/** Aggregates only: counts per day and per funnel step. Synthetic accounts are left out. */
@Injectable()
export class AdminAnalyticsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async overview(days: number) {
    const [funnel, daily, retention] = await Promise.all([
      this.pool.query<{ name: string; n: number }>(
        `SELECT name, count(DISTINCT coalesce(anonymous_id::text, user_id::text))::int AS n
           FROM analytics_events
          WHERE name = ANY($1) AND occurred_at > now() - make_interval(days => $2)
          GROUP BY name`,
        [FUNNEL, days],
      ),
      this.pool.query(
        `SELECT d::date AS day,
                (SELECT count(*)::int FROM users u WHERE NOT u.is_synthetic AND u.created_at >= d AND u.created_at < d + interval '1 day') AS signups,
                (SELECT count(*)::int FROM users u WHERE NOT u.is_synthetic AND u.last_active_at >= d AND u.last_active_at < d + interval '1 day') AS "lastSeen"
           FROM generate_series(date_trunc('day', now()) - make_interval(days => $1 - 1), date_trunc('day', now()), interval '1 day') d
          ORDER BY d`,
        [days],
      ),
      // Day-7 retention: members who joined 7–14 days ago and were active 7+ days after joining.
      this.pool.query<{ cohort: number; retained: number }>(
        `SELECT count(*)::int AS cohort,
                count(*) FILTER (WHERE last_active_at >= created_at + interval '7 days')::int AS retained
           FROM users WHERE NOT is_synthetic AND created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'`,
      ),
    ]);
    const counts = new Map(funnel.rows.map((r) => [r.name, r.n]));
    return {
      days,
      funnel: FUNNEL.map((name) => ({ name, people: counts.get(name) ?? 0 })),
      daily: daily.rows,
      day7Retention: retention.rows[0],
    };
  }
}

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('v1/admin/analytics')
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Get()
  @RequirePermission('dashboard:read')
  @ApiOperation({
    summary: 'Onboarding funnel, daily sign-ups and day-7 retention (aggregates only)',
  })
  overview(@Query('days') days?: string) {
    const d = Number(days);
    return this.analytics.overview(Number.isInteger(d) && d >= 1 && d <= 90 ? d : 14);
  }
}
