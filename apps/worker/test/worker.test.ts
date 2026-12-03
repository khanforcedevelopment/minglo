import { describe, expect, it, vi } from 'vitest';
import { relayOutboxBatch } from '../src/outbox';
import { defaultJobOptions, isFinalFailure } from '../src/queues';

describe('queue policy', () => {
  it('uses bounded retries with exponential backoff', () => {
    expect(defaultJobOptions.attempts).toBe(5);
    expect(defaultJobOptions.backoff).toMatchObject({ type: 'exponential' });
  });

  it('detects final failures for dead-lettering', () => {
    expect(isFinalFailure(4, 5)).toBe(false);
    expect(isFinalFailure(5, 5)).toBe(true);
    expect(isFinalFailure(1, undefined)).toBe(true);
  });
});

describe('relayOutboxBatch', () => {
  function fakePool(rows: unknown[], failOnPublishUpdate = false) {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim().split(/\s+/)[0]!);
        if (sql.includes('SELECT id')) return { rows };
        if (failOnPublishUpdate && sql.startsWith('UPDATE')) throw new Error('db down');
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    return { pool: { connect: vi.fn(async () => client) }, client, queries };
  }

  it('publishes with deterministic job ids and marks rows published', async () => {
    const { pool, queries } = fakePool([
      {
        id: '1',
        aggregate_type: 'user',
        aggregate_id: 'u1',
        event_type: 'user.created',
        payload: {},
        created_at: new Date(),
      },
      {
        id: '2',
        aggregate_type: 'user',
        aggregate_id: 'u2',
        event_type: 'user.created',
        payload: {},
        created_at: new Date(),
      },
    ]);
    const publish = vi.fn(async () => undefined);
    const count = await relayOutboxBatch(pool as never, { publish });
    expect(count).toBe(2);
    expect(publish.mock.calls.map((c) => (c as unknown[])[2])).toEqual(['outbox-1', 'outbox-2']);
    expect(queries).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT']);
  });

  it('rolls back when marking fails so events are retried', async () => {
    const { pool, queries, client } = fakePool(
      [
        {
          id: '9',
          aggregate_type: 'x',
          aggregate_id: 'y',
          event_type: 'e',
          payload: {},
          created_at: new Date(),
        },
      ],
      true,
    );
    await expect(
      relayOutboxBatch(pool as never, { publish: async () => undefined }),
    ).rejects.toThrow('db down');
    expect(queries).toContain('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });
});
