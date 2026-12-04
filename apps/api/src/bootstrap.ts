import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { ApiEnv } from '@minglo/config';
import { type Logger, sanitizeRequestId } from '@minglo/observability';
import type { Redis } from 'ioredis';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { API_ENV, LOGGER, REDIS } from './infra/tokens';

export function buildOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Minglo API')
    .setDescription('Minglo backend REST API. Meet. Match. Mingle.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}

/** Creates and configures (but does not listen) the Nest/Fastify application. */
export async function createApp(): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    logger: false,
    trustProxy: true,
    bodyLimit: 1_048_576,
    // Signed media URLs carry their grant in a path segment.
    maxParamLength: 1024,
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) =>
      sanitizeRequestId(req.headers['x-request-id']),
    // Request timeout guard; long-running work belongs in background workers.
    connectionTimeout: 30_000,
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: false,
    logger: ['error', 'warn'],
    // Raw JSON bodies are kept for webhook signature checks (RevenueCat).
    rawBody: true,
  });

  const env = app.get<ApiEnv>(API_ENV);
  const logger = app.get<Logger>(LOGGER);
  const redis = app.get<Redis>(REDIS);
  const fastify = app.getHttpAdapter().getInstance();

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    // Distributed rate limiting across stateless API instances.
    redis,
    nameSpace: 'ratelimit:api:',
    skipOnError: true,
    allowList: (req) => req.url === '/health' || req.url === '/ready',
  });

  // Raw media bodies for the local storage driver's signed upload URLs.
  fastify.addContentTypeParser(
    /^(image|video)\//,
    { parseAs: 'buffer', bodyLimit: 52_428_800 },
    (_req: unknown, body: Buffer, done: (err: Error | null, body?: Buffer) => void) =>
      done(null, body),
  );

  fastify.addHook('onRequest', async (req, reply) => {
    void reply.header('x-request-id', req.id);
  });
  fastify.addHook('onResponse', async (req, reply) => {
    logger.info(
      {
        requestId: req.id,
        method: req.method,
        route: req.routeOptions?.url ?? req.url,
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });
  fastify.addHook('onTimeout', async (req) => {
    logger.warn({ requestId: req.id, url: req.url }, 'request timed out');
  });

  app.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
    credentials: true,
  });
  app.useGlobalFilters(new HttpExceptionFilter(logger));
  app.enableShutdownHooks();

  if (env.ENABLE_API_DOCS && env.APP_ENV !== 'production') {
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app));
  }

  return app;
}
