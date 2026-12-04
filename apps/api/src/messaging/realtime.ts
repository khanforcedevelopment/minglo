import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from '@minglo/observability';
import type { RealtimeEvent } from '@minglo/types';
import type { Redis } from 'ioredis';
import { LOGGER, REDIS } from '../infra/tokens';
import { conversationMembersKey, userChannel } from './sql';

const MEMBERS_TTL_SECONDS = 30 * 86_400;

/**
 * Notifies online devices through Redis pub/sub. This is a best-effort fast
 * path only: messages are already committed to Postgres, and devices that miss
 * an event catch up with `GET /v1/conversations/:id/messages?after=<seq>`.
 */
@Injectable()
export class RealtimePublisher {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async publish(userId: string, event: RealtimeEvent): Promise<void> {
    try {
      await this.redis.publish(userChannel(userId), JSON.stringify(event));
    } catch (err) {
      // Never log the event: it can contain private message text.
      this.logger.warn(
        { err: (err as Error).message, type: event.type },
        'realtime publish failed',
      );
    }
  }

  /** Lets the gateway check typing signals without a database round trip. */
  async allowMembers(conversationId: string, userIds: [string, string]): Promise<void> {
    try {
      const key = conversationMembersKey(conversationId);
      await this.redis
        .multi()
        .sadd(key, ...userIds)
        .expire(key, MEMBERS_TTL_SECONDS)
        .exec();
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, 'conversation member cache failed');
    }
  }

  async revokeMembers(conversationId: string): Promise<void> {
    await this.redis.del(conversationMembersKey(conversationId)).catch(() => undefined);
  }
}
