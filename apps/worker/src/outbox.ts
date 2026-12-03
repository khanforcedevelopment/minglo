import type { Pool } from '@minglo/database';

export interface OutboxRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: unknown;
  created_at: Date;
}

export interface EventPublisher {
  /** Must be idempotent for the same `jobId`. */
  publish(eventType: string, payload: unknown, jobId: string): Promise<void>;
}

/**
 * Transactional-outbox relay. Claims a batch with FOR UPDATE SKIP LOCKED so
 * many worker replicas can run concurrently without double-publishing, then
 * enqueues each event with a deterministic job id (outbox-<id>) so a crash
 * between enqueue and commit cannot create duplicates downstream.
 */
export async function relayOutboxBatch(
  pool: Pool,
  publisher: EventPublisher,
  batchSize = 100,
): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, aggregate_type, aggregate_id, event_type, payload, created_at
         FROM public.outbox_events
        WHERE published_at IS NULL
        ORDER BY id
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );
    for (const row of rows) {
      await publisher.publish(
        row.event_type,
        {
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          payload: row.payload,
          outboxId: row.id,
        },
        `outbox-${row.id}`,
      );
    }
    if (rows.length > 0) {
      await client.query(
        'UPDATE public.outbox_events SET published_at = now(), attempts = attempts + 1 WHERE id = ANY($1::bigint[])',
        [rows.map((r) => r.id)],
      );
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
