import { Controller, Get, HttpCode, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { HealthService } from './health.service';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Liveness: the process is running. No dependency checks (avoid restart storms). */
  @Get('health')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Process is alive' })
  liveness() {
    return this.health.liveness();
  }

  /** Readiness: dependencies reachable; load balancers route traffic only when 200. */
  @Get('ready')
  @ApiOkResponse({ description: 'Ready to receive traffic' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is unavailable' })
  async readiness(@Res({ passthrough: true }) reply: FastifyReply) {
    const result = await this.health.readiness();
    reply.status(result.status === 'ready' ? 200 : 503);
    return result;
  }

  @Get('v1/version')
  @ApiOkResponse({ description: 'Build and compatibility information' })
  version() {
    return this.health.version();
  }
}
