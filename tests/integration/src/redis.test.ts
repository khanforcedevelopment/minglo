import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';

const url = process.env.REDIS_URL;

describe.skipIf(!url)('redis (integration)', () => {
  const redis = url ? new Redis(url) : undefined;
  afterAll(async () => {
    await redis?.quit();
  });

  it('is reachable and honours TTLs used for caching and rate limits', async () => {
    expect(await redis!.ping()).toBe('PONG');
    const key = `it:ttl:${Date.now()}`;
    await redis!.set(key, '1', 'EX', 5);
    const ttl = await redis!.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5);
    await redis!.del(key);
  });
});
