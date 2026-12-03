import { createServer } from 'node:http';
import { parseEnv, workerEnvSchema } from '@minglo/config';
import { createPool, pingDatabase } from '@minglo/database';
import { createLogger } from '@minglo/observability';
import { type Job, Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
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
  });

  const systemQueue = new Queue(QUEUES.system, { connection, defaultJobOptions });
  const domainEvents = new Queue(QUEUES.domainEvents, { connection, defaultJobOptions });
  const deadLetter = new Queue(QUEUES.deadLetter, { connection });

  // Repeating schedulers are idempotent upserts, safe across many replicas.
  await systemQueue.upsertJobScheduler('outbox-relay', { every: 5_000 }, { name: 'outbox.relay' });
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
        case 'system.heartbeat':
          await connection.set('worker:heartbeat', new Date().toISOString(), 'EX', 120);
          return { ok: true };
        default:
          throw new Error(`Unknown system job: ${job.name}`);
      }
    },
    { connection, concurrency: 1 },
  );

  // Domain events have no consumers until later phases; they are acknowledged
  // and counted so the pipeline can be verified end-to-end.
  const domainWorker = new Worker(
    QUEUES.domainEvents,
    async (job: Job) => {
      logger.info(
        { event: job.name, jobId: job.id },
        'domain event received (no handlers registered yet)',
      );
      return { handled: false };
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
