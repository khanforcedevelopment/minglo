import { sweepCalls } from './calls';
import { sweepBilling } from './billing';
import { reconcileCoins } from './coins';
import { cleanupAnalytics, qualifyReferrals } from './growth';
import { sweepLive } from './live';
import { createServer } from 'node:http';
import { parseEnv, workerEnvSchema } from '@minglo/config';
import { createPool, pingDatabase } from '@minglo/database';
import { createLogger } from '@minglo/observability';
import { type Job, Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { type OutboxEnvelope, handleDomainEvent } from './delivery/handlers';
import { PermanentDeliveryError, createProviders } from './delivery/providers';
import {
  cleanupAuthArtifacts,
  cleanupDiscoverArtifacts,
  cleanupMatchArtifacts,
  cleanupMedia,
  drainStorageDeletions,
  processDueDeletions,
} from './maintenance';
import {
  cleanupMessaging,
  createExpoPushProvider,
  createLogPushProvider,
  ensurePartitions,
} from './messaging';
import { trimFeeds } from './social';
import { createStorageDeleter } from './storage';
import { relayOutboxBatch } from './outbox';
import { type DeadLetterPayload, QUEUES, defaultJobOptions, isFinalFailure } from './queues';

async function main(): Promise<void> {
  const env = parseEnv(workerEnvSchema);
  const logger = createLogger({
    service: 'worker',
    level: env.LOG_LEVEL,
    environment: env.APP_ENV,
    version: env.APP_VERSION,
  });
  // BullMQ requires maxRetriesPerRequest: null for blocking worker connections.
  const connection = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    connectionName: 'minglo-worker',
  });
  const pool = createPool({
    connectionString: env.DATABASE_URL,
    max: 5,
    applicationName: 'minglo-worker',
    onIdleError: (err) => logger.warn({ err: err.message }, 'idle database connection lost'),
  });

  const providers = createProviders(env, logger);
  if (env.PUSH_PROVIDER === 'log' && env.APP_ENV !== 'development' && env.APP_ENV !== 'test') {
    logger.warn('PUSH_PROVIDER=log outside development: push notifications are not sent');
  }
  const push =
    env.PUSH_PROVIDER === 'expo'
      ? createExpoPushProvider(env.EXPO_ACCESS_TOKEN)
      : createLogPushProvider(logger);
  // Publishing works on the shared connection; it never enters subscriber mode.
  const realtime = {
    exists: (key: string) => connection.exists(key),
    publish: (channel: string, message: string) => connection.publish(channel, message),
  };
  const storage = createStorageDeleter(env);

  const systemQueue = new Queue(QUEUES.system, { connection, defaultJobOptions });
  const domainEvents = new Queue(QUEUES.domainEvents, { connection, defaultJobOptions });
  const deadLetter = new Queue(QUEUES.deadLetter, { connection });

  // Repeating schedulers are idempotent upserts, safe across many replicas.
  await systemQueue.upsertJobScheduler('outbox-relay', { every: 5_000 }, { name: 'outbox.relay' });
  await systemQueue.upsertJobScheduler(
    'account-deletions',
    { every: 10 * 60_000 },
    { name: 'account.process-deletions' },
  );
  await systemQueue.upsertJobScheduler(
    'auth-cleanup',
    { every: 60 * 60_000 },
    { name: 'auth.cleanup' },
  );
  await systemQueue.upsertJobScheduler(
    'match-cleanup',
    { every: 6 * 60 * 60_000 },
    { name: 'match.cleanup' },
  );
  await systemQueue.upsertJobScheduler(
    'media-cleanup',
    { every: 15 * 60_000 },
    { name: 'media.cleanup' },
  );
  await systemQueue.upsertJobScheduler(
    'storage-deletions',
    { every: 60_000 },
    { name: 'storage.drain-deletions' },
  );
  await systemQueue.upsertJobScheduler(
    'messaging-maintenance',
    { every: 12 * 60 * 60_000 },
    { name: 'messaging.maintenance' },
  );
  await systemQueue.upsertJobScheduler('calls-sweep', { every: 60_000 }, { name: 'calls.sweep' });
  await systemQueue.upsertJobScheduler('live-sweep', { every: 60_000 }, { name: 'live.sweep' });
  await systemQueue.upsertJobScheduler(
    'coins-reconcile',
    { every: 60 * 60_000 },
    { name: 'coins.reconcile' },
  );
  await systemQueue.upsertJobScheduler(
    'growth-referrals',
    { every: 60 * 60_000 },
    { name: 'growth.referrals' },
  );
  await systemQueue.upsertJobScheduler(
    'billing-sweep',
    { every: 15 * 60_000 },
    { name: 'billing.sweep' },
  );
  await systemQueue.upsertJobScheduler(
    'heartbeat',
    { every: 30_000 },
    { name: 'system.heartbeat' },
  );

  const systemWorker = new Worker(
    QUEUES.system,
    async (job: Job) => {
      switch (job.name) {
        case 'outbox.relay': {
          const count = await relayOutboxBatch(pool, {
            publish: async (eventType, payload, jobId) => {
              await domainEvents.add(eventType, payload, { jobId });
            },
          });
          if (count > 0) logger.info({ count }, 'outbox events relayed');
          return { relayed: count };
        }
        case 'account.process-deletions': {
          const deleted = await processDueDeletions(pool);
          if (deleted > 0) logger.info({ deleted }, 'scheduled account deletions completed');
          return { deleted };
        }
        case 'auth.cleanup':
          return cleanupAuthArtifacts(pool);
        case 'match.cleanup':
          return {
            match: await cleanupMatchArtifacts(pool),
            discover: await cleanupDiscoverArtifacts(pool),
            feeds: await trimFeeds(pool),
          };
        case 'media.cleanup':
          return cleanupMedia(pool);
        case 'messaging.maintenance':
          return {
            partitionsCreated: await ensurePartitions(pool),
            ...(await cleanupMessaging(pool)),
          };
        case 'calls.sweep': {
          const result = await sweepCalls(pool, { push, realtime, logger });
          if (result.missed + result.ended + result.alerts > 0) logger.info(result, 'calls swept');
          return result;
        }
        case 'live.sweep': {
          const result = await sweepLive(pool, { link: connection, logger });
          if (result.ended + result.alerts > 0) logger.info(result, 'live swept');
          return result;
        }
        case 'coins.reconcile': {
          const result = await reconcileCoins(pool);
          if (result.mismatches > 0) logger.error(result, 'coin ledger mismatch: needs review');
          else if (result.farming > 0) logger.warn(result, 'possible gift farming flagged');
          return result;
        }
        case 'growth.referrals': {
          const result = await qualifyReferrals(pool);
          const removed = await cleanupAnalytics(pool);
          if (result.rewarded + result.rejected + removed > 0) {
            logger.info({ ...result, analyticsRemoved: removed }, 'referrals checked');
          }
          return { ...result, analyticsRemoved: removed };
        }
        case 'billing.sweep': {
          const result = await sweepBilling(pool);
          if (result.expired + result.incognitoOff > 0) logger.info(result, 'billing swept');
          return result;
        }
        case 'storage.drain-deletions': {
          let removed = 0;
          for (let i = 0; i < 10; i++) {
            const n = await drainStorageDeletions(pool, storage);
            removed += n;
            if (n === 0) break;
          }
          if (removed > 0) logger.info({ removed }, 'stored files deleted');
          return { removed };
        }
        case 'system.heartbeat':
          await connection.set('worker:heartbeat', new Date().toISOString(), 'EX', 120);
          return { ok: true };
        default:
          throw new Error(`Unknown system job: ${job.name}`);
      }
    },
    { connection, concurrency: 1 },
  );

  // Domain events from the outbox. Unknown events are acknowledged so the
  // pipeline never blocks; permanent delivery failures are not retried.
  const domainWorker = new Worker(
    QUEUES.domainEvents,
    async (job: Job) => {
      try {
        const handled = await handleDomainEvent(job.name, job.data as OutboxEnvelope, {
          sealingKey: env.DATA_SEALING_KEY,
          email: providers.email,
          sms: providers.sms,
          logger,
          moderation: { db: pool, provider: env.MODERATION_PROVIDER, appEnv: env.APP_ENV },
          push,
          realtime,
        });
        return { handled };
      } catch (err) {
        if (err instanceof PermanentDeliveryError) {
          logger.error(
            { event: job.name, jobId: job.id, err: err.message },
            'permanent delivery failure',
          );
          await job.discard();
        }
        throw err;
      }
    },
    { connection, concurrency: env.WORKER_CONCURRENCY },
  );

  for (const worker of [systemWorker, domainWorker]) {
    worker.on('failed', (job, err) => {
      if (!job) return;
      logger.warn(
        { queue: worker.name, job: job.name, attempts: job.attemptsMade, err: err.message },
        'job failed',
      );
      if (isFinalFailure(job.attemptsMade, job.opts.attempts)) {
        const payload: DeadLetterPayload = {
          queue: worker.name,
          jobName: job.name,
          jobId: job.id,
          attemptsMade: job.attemptsMade,
          failedReason: err.message,
          data: job.data,
          failedAt: new Date().toISOString(),
        };
        void deadLetter.add('dead-letter', payload, { jobId: `${worker.name}-${job.id}` });
      }
    });
    worker.on('error', (err) =>
      logger.error({ queue: worker.name, err: err.message }, 'worker error'),
    );
  }

  const startedAt = Date.now();
  const health = createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/health') {
      return reply(200, {
        status: 'ok',
        service: 'worker',
        version: env.APP_VERSION,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      });
    }
    if (req.url === '/ready') {
      void Promise.allSettled([
        connection.ping(),
        pingDatabase(pool),
        domainEvents.getJobCounts(),
        deadLetter.getJobCounts(),
      ]).then(([redis, db, events, dlq]) => {
        const ok = redis.status === 'fulfilled' && db.status === 'fulfilled';
        reply(ok ? 200 : 503, {
          status: ok ? 'ready' : 'not_ready',
          service: 'worker',
          checks: {
            redis: { status: redis.status === 'fulfilled' ? 'up' : 'down' },
            database: { status: db.status === 'fulfilled' ? 'up' : 'down' },
          },
          queues: {
            domainEvents: events.status === 'fulfilled' ? events.value : null,
            deadLetter: dlq.status === 'fulfilled' ? dlq.value : null,
          },
          timestamp: new Date().toISOString(),
        });
      });
      return;
    }
    reply(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  health.listen(env.WORKER_HEALTH_PORT, () =>
    logger.info({ port: env.WORKER_HEALTH_PORT }, 'Minglo worker running'),
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'worker shutting down; finishing in-flight jobs');
    health.close();
    await Promise.allSettled([systemWorker.close(), domainWorker.close()]);
    await Promise.allSettled([systemQueue.close(), domainEvents.close(), deadLetter.close()]);
    await Promise.allSettled([pool.end(), connection.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('Failed to start worker:', (err as Error).message);
  process.exit(1);
});
