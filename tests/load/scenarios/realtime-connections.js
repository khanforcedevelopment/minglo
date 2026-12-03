import ws from 'k6/ws';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

const URL = __ENV.WS_URL || 'ws://localhost:4100/ws';
// A valid access token from POST /v1/auth/... (dev: register a test account first).
const ACCESS_TOKEN = __ENV.ACCESS_TOKEN;
if (!ACCESS_TOKEN) throw new Error('Set ACCESS_TOKEN (sockets must authenticate since Phase 2)');
const rtt = new Trend('ws_ping_rtt', true);

export const options = {
  vus: 50,
  duration: '1m',
  thresholds: { ws_ping_rtt: ['p(95)<200'], checks: ['rate>0.99'] },
};

export default function () {
  const res = ws.connect(URL, {}, (socket) => {
    let sentAt = 0;
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'hello') {
        socket.send(JSON.stringify({ type: 'auth', data: { accessToken: ACCESS_TOKEN } }));
        return;
      }
      if (msg.type === 'welcome' || msg.type === 'pong') {
        if (msg.type === 'pong') rtt.add(Date.now() - sentAt);
        sentAt = Date.now();
        socket.send(JSON.stringify({ type: 'ping', id: String(sentAt) }));
      }
    });
    socket.setTimeout(() => socket.close(), 10000);
  });
  check(res, { 'connected (101)': (r) => r && r.status === 101 });
}
