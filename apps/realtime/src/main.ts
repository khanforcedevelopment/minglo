import { parseEnv, realtimeEnvSchema } from '@minglo/config';
import { createLogger } from '@minglo/observability';
import { Redis } from 'ioredis';
import { createAuthenticator } from './auth';
import { createGateway } from './server';

async function main(): Promise<void> {
  const env = parseEnv(realtimeEnvSchema);
  const logger = createLogger({
    service: 'realtime',
    level: env.LOG_LEVEL,
    environment: env.APP_ENV,
    version: env.APP_VERSION,
  });
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    connectionName: 'minglo-realtime',
  });

  // Subscribing puts a Redis connection into subscriber mode, so it gets its own.
  const subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    connectionName: 'minglo-realtime-sub',
  });
  const gateway = await createGateway({
    env,
    logger,
    presence: redis,
    auth: createAuthenticator(env, redis),
    bus: {
      subscribe: (channel) => subscriber.subscribe(channel),
      unsubscribe: (channel) => subscriber.unsubscribe(channel),
      onMessage: (handler) => subscriber.on('message', handler),
      publish: (channel, message) => redis.publish(channel, message),
      members: (key) => redis.smembers(key),
      isMember: async (key, member) => (await redis.sismember(key, member)) === 1,
    },
  });
  await gateway.app.listen({ port: env.REALTIME_PORT, host: env.REALTIME_HOST });
  logger.info({ port: env.REALTIME_PORT }, 'Minglo realtime gateway listening');

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal, connections: gateway.connectionCount() }, 'draining realtime gateway');
    await gateway.drain();
    await gateway.app.close();
    await subscriber.quit();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('Failed to start realtime gateway:', (err as Error).message);
  process.exit(1);
});
