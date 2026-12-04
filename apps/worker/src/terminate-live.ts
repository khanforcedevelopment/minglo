/**
 * Emergency stop for a live stream, for on-call moderators until the admin
 * dashboard exists (Phase 13):
 *
 *   pnpm --filter @minglo/worker live:terminate <streamId> --reason "..." [--admin <adminUserId>]
 *
 * Uses DATABASE_URL and REDIS_URL from the environment. Ends the stream for
 * everyone at once and records the action.
 */
import { createPool } from '@minglo/database';
import { Redis } from 'ioredis';
import { terminateLiveStream } from './live';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const streamId = process.argv[2];
  const reason = arg('reason');
  const adminId = arg('admin') ?? null;
  if (!streamId || !UUID_RE.test(streamId) || !reason || (adminId && !UUID_RE.test(adminId))) {
    console.error('Usage: live:terminate <streamId> --reason "why" [--admin <adminUserId>]');
    process.exit(2);
  }
  const { DATABASE_URL, REDIS_URL } = process.env;
  if (!DATABASE_URL || !REDIS_URL) {
    console.error('DATABASE_URL and REDIS_URL must be set');
    process.exit(2);
  }
  const pool = createPool({
    connectionString: DATABASE_URL,
    max: 1,
    applicationName: 'minglo-live-terminate',
  });
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });
  try {
    const done = await terminateLiveStream(pool, redis, { streamId, adminId, reason });
    console.warn(done ? `Stream ${streamId} terminated.` : `Stream ${streamId} was not live.`);
  } finally {
    await pool.end();
    await redis.quit();
  }
}

main().catch((err: unknown) => {
  console.error('live:terminate failed:', (err as Error).message);
  process.exit(1);
});
