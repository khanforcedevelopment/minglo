import 'reflect-metadata';
import type { ApiEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';
import { createApp } from './bootstrap';
import { HealthService } from './health/health.service';
import { API_ENV, LOGGER } from './infra/tokens';

const DRAIN_DELAY_MS = Number(process.env.SHUTDOWN_DRAIN_MS ?? 5_000);

async function main(): Promise<void> {
  const app = await createApp();
  const env = app.get<ApiEnv>(API_ENV);
  const logger = app.get<Logger>(LOGGER);
  const health = app.get(HealthService);

  await app.listen({ port: env.API_PORT, host: env.API_HOST });
  logger.info({ port: env.API_PORT, env: env.APP_ENV }, 'Minglo API listening');

  // Graceful shutdown: fail readiness first so the load balancer drains traffic,
  // then close the server (Nest shutdown hooks close DB/Redis).
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutdown requested; draining connections');
    health.markShuttingDown();
    setTimeout(
      () => {
        app
          .close()
          .then(() => process.exit(0))
          .catch((err: unknown) => {
            logger.error({ err: (err as Error).message }, 'error during shutdown');
            process.exit(1);
          });
      },
      env.APP_ENV === 'development' ? 0 : DRAIN_DELAY_MS,
    );
  };
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('Failed to start Minglo API:', (err as Error).message);
  process.exit(1);
});
