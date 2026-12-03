# Scalability — architecture path to 1M users

> These are **planning estimates**, not measured capacity. The only measurements so far are local smoke tests on a single dev container (see bottom). Every tier transition must be validated with load tests on staging before it is relied on.

## Assumptions

- DAU ≈ 20–25 % of registered users; peak concurrent ≈ 8–10 % of DAU.
- Each concurrent user holds ≤ 1 WebSocket and makes ~0.2–0.5 API req/s while active (swiping, chat).
- Messages are the dominant write path (≈ 30–60 per DAU per day once chat ships).

## Growth profiles

| Profile | Registered | DAU  | Peak concurrent | Peak API rps | API                | Realtime                   | Postgres                                                                                 | Redis                                         | Workers                         |
| ------- | ---------- | ---- | --------------- | ------------ | ------------------ | -------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------- |
| Dev     | —          | —    | —               | —            | 1 local            | 1 local                    | Docker                                                                                   | Docker                                        | 1 local                         |
| Launch  | 1k         | 250  | 25              | ~15          | 1 small (0.5 vCPU) | 1 small                    | Managed small (2 GB)                                                                     | 256 MB managed                                | 1                               |
| Early   | 10k        | 2.5k | 250             | ~120         | 2 (HA)             | 2                          | 4 GB, PITR backups                                                                       | 1 GB                                          | 1–2                             |
| Growth  | 100k       | 25k  | 2.5k            | ~1.2k        | 3–6, autoscaled    | 2–4                        | 8–16 GB + 1 read replica, PgBouncer/Supavisor                                            | 2–4 GB, HA                                    | 2–4                             |
| Scale   | 500k       | 120k | 12k             | ~6k          | 8–16               | 6–10                       | 32–64 GB primary + 2 replicas; partition messages                                        | Redis cluster / sharded pub/sub               | 4–8, per-queue                  |
| 1M      | 1M         | 250k | 25k             | ~12k         | 15–30 across 2 AZs | 10–20 (≈2–3k sockets each) | 64 GB+ primary, 2–3 replicas, messages partitioned monthly, consider separate chat store | Redis cluster (cache) + dedicated queue Redis | 8–16, autoscaled on queue depth |

## Scaling triggers (act when sustained for 15 min at peak)

- API p95 > 300 ms or CPU > 65 % → add instances.
- Realtime > 70 % of per-instance connection cap or event-loop lag > 50 ms → add instances.
- Postgres CPU > 60 %, connections > 70 % of pool, or replica lag > 2 s → add pooler/replica, then scale vertically.
- Redis memory > 70 % (noeviction!) → scale before it rejects writes.
- Queue wait time p95 > 30 s or DLQ growth → add workers / investigate.

## Design choices that make this path possible (already in Phase 1)

- Stateless API and realtime instances behind a load balancer; presence and pub/sub in Redis.
- Graceful drain on deploy (readiness down, 1012 close) for zero-downtime rolling releases.
- UUID v7 keys (insert locality), PostGIS GIST index for geo queries, monthly partitioning pattern (audit log) to reuse for messages/events.
- Transactional outbox + BullMQ so heavy work (notifications, fan-out) is asynchronous and retryable.
- Rate limiting backed by Redis so limits hold across instances.
- Feature flags + min app version to shed load or disable features quickly.
- Cursor pagination with capped page size.

## Planned work by tier

- **10k**: staging environment, real load tests, CDN for media, Sentry/OTel, backups + restore drill.
- **100k**: read replicas for discovery queries, PgBouncer/Supavisor transaction pooling, precomputed discovery candidates in Redis, image resizing pipeline.
- **500k**: message table partitioning, Redis cluster, per-region media CDN, separate realtime fan-out channel per conversation shard.
- **1M**: multi-AZ everything, evaluate dedicated chat store, search service for discovery, autoscaling on custom metrics, chaos/failover drills.

## Measured so far (local, single container — not a capacity claim)

- k6 smoke (5 VUs, 30 s, `/health`, `/ready`, `/v1/app-config`): 885 requests, 0 % errors, p95 5.55 ms.
- k6 realtime (50 concurrent sockets, 60 s, tight ping loop): 300 sessions, 100 % connected, ~3.3 M ping/pong frames, ping RTT p95 2 ms, connect p95 22 ms.
