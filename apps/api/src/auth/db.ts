import type { Pool, PoolClient } from '@minglo/database';

/** Anything that can run a query: the pool or a client inside a transaction. */
export type Queryable = Pool | PoolClient;

export async function insertOutboxEvent(
  db: Queryable,
  event: { aggregateType: string; aggregateId: string; eventType: string; payload: unknown },
): Promise<void> {
  await db.query(
    `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
     VALUES ($1, $2, $3, $4)`,
    [event.aggregateType, event.aggregateId, event.eventType, JSON.stringify(event.payload)],
  );
}
