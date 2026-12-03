import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:4000';

export const options = {
  vus: 5,
  duration: '30s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:health}': ['p(95)<100'],
    'http_req_duration{endpoint:app-config}': ['p(95)<300'],
  },
};

export default function () {
  const health = http.get(`${BASE}/health`, { tags: { endpoint: 'health' } });
  check(health, { 'health 200': (r) => r.status === 200 });

  const ready = http.get(`${BASE}/ready`, { tags: { endpoint: 'ready' } });
  check(ready, { 'ready 200': (r) => r.status === 200 });

  const config = http.get(`${BASE}/v1/app-config`, { tags: { endpoint: 'app-config' } });
  check(config, {
    'config 200': (r) => r.status === 200,
    'config has flags': (r) => !!r.json('features'),
  });

  sleep(0.5);
}
