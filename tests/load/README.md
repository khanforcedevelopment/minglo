# Load tests (k6)

Scripts here are **definitions**, not results. Results are only recorded in
`docs/capacity-reports/` after a real run, with the environment described.

| Script                              | Purpose                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `scenarios/smoke.js`                | Phase 1 smoke: health, readiness, version, app-config. Tiny load, safe locally. |
| `scenarios/baseline-api.js`         | Baseline ramp for the public read endpoints (staging only).                     |
| `scenarios/realtime-connections.js` | WebSocket connect + ping/pong round trips.                                      |

Run locally with Docker (no install needed):

```bash
docker run --rm -i --network host -e BASE_URL=http://localhost:4000 \
  -v "$PWD/tests/load:/scripts" grafana/k6 run /scripts/scenarios/smoke.js
```

Rules (from the master plan):

- Never run large tests against production or third-party providers without written approval.
- Mock SMS, payment and RTC providers during synthetic tests.
- Define thresholds before running; a run "passes" only if k6 reports all thresholds met.
- Stages 1–5 (100 → 50,000 concurrent users) run in isolated staging environments sized per `SCALABILITY.md`.
