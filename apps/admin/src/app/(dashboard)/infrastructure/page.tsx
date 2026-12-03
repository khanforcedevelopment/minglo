import { Card, PageHeader, StatusDot } from '@/components/ui';
import { adminApi } from '@/lib/api';

const SERVICES = [
  { name: 'API', url: process.env.ADMIN_API_URL ?? 'http://localhost:4000' },
  { name: 'Realtime gateway', url: process.env.ADMIN_REALTIME_URL ?? 'http://localhost:4100' },
  { name: 'Workers', url: process.env.ADMIN_WORKER_URL ?? 'http://localhost:4200' },
];

export default async function Infrastructure() {
  const results = await Promise.all(
    SERVICES.map(async (s) => ({ ...s, result: await adminApi.serviceHealth(s.url) })),
  );
  return (
    <>
      <PageHeader
        title="Infrastructure"
        description="Live service health. Metrics dashboards (latency, queues, DB, Redis) arrive with observability in Phase 16."
      />
      <div className="grid gap-4 md:grid-cols-3">
        {results.map(({ name, url, result }) => (
          <Card key={name}>
            <div className="flex items-center gap-2">
              <StatusDot status={result.ok ? 'up' : 'down'} />
              <p className="font-semibold">{name}</p>
            </div>
            <p className="mt-2 break-all text-xs text-ink-400">{url}</p>
            <p className="mt-3 text-sm text-ink-300">
              {result.ok
                ? `v${result.data.version} · up ${result.data.uptimeSeconds}s`
                : `Unreachable: ${result.error}`}
            </p>
          </Card>
        ))}
      </div>
    </>
  );
}
