import http from 'k6/http';
import { check, sleep } from 'k6';

// Stage 1 target from the plan: 100 concurrent users. Run against STAGING only.
const BASE = __ENV.BASE_URL;
if (!BASE) throw new Error('BASE_URL is required (staging URL). Refusing to default to anything.');

export const options = {
  stages: [
    { duration: '2m', target: 25 },
    { duration: '5m', target: 100 },
    { duration: '10m', target: 100 },
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.005'],
    http_req_duration: ['p(95)<300', 'p(99)<800'],
  },
};

export default function () {
  const res = http.get(`${BASE}/v1/app-config`);
  check(res, { 200: (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);
}
