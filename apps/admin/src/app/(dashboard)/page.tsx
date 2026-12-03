import { Card, PageHeader, PhaseNotice, StatusDot } from '@/components/ui';
import { adminApi } from '@/lib/api';

const KPIS = [
  'Registered users',
  'Daily active users',
  'Monthly active users',
  'Concurrent users',
  'New registrations (24h)',
  'Verified profiles',
  'Matches',
  'Messages (24h)',
  'Active live streams',
  'Active subscriptions',
  'Revenue (30d)',
  'Open reports',
];

export default async function Overview() {
  const [health, ready, config] = await Promise.all([
    adminApi.health(),
    adminApi.ready(),
    adminApi.appConfig(),
  ]);
  const enabledFlags = config.ok
    ? Object.values(config.data.features).filter(Boolean).length
    : null;
  const totalFlags = config.ok ? Object.keys(config.data.features).length : null;

  return (
    <>
      <PageHeader title="Overview" description="Platform health and key metrics." />
      <div className="mb-6">
        <PhaseNotice phase={13}>
          Business metrics are computed from aggregated analytics tables once users exist. No
          numbers are shown until real data is available — nothing on this page is simulated.
        </PhaseNotice>
      </div>

      <section
        aria-label="Key metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {KPIS.map((k) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wider text-ink-400">{k}</p>
            <p className="mt-3 text-3xl font-bold text-ink-600">—</p>
            <p className="mt-1 text-xs text-ink-400">No data yet</p>
          </Card>
        ))}
      </section>

      <section aria-label="System status" className="mt-8 grid gap-4 lg:grid-cols-3">
        <Card>
          <p className="text-sm font-semibold">API liveness</p>
          <div className="mt-3 flex items-center gap-2 text-sm">
            <StatusDot status={health.ok ? 'up' : 'down'} />
            {health.ok
              ? `Up · v${health.data.version} · ${health.data.uptimeSeconds}s uptime`
              : `Unreachable (${health.error})`}
          </div>
        </Card>
        <Card>
          <p className="text-sm font-semibold">API readiness</p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {ready.ok ? (
              Object.entries(ready.data.checks).map(([name, c]) => (
                <li key={name} className="flex items-center gap-2">
                  <StatusDot status={c.status} />
                  <span className="capitalize">{name}</span>
                  {c.latencyMs !== undefined ? (
                    <span className="text-ink-400">{c.latencyMs} ms</span>
                  ) : null}
                </li>
              ))
            ) : (
              <li className="flex items-center gap-2">
                <StatusDot status="down" /> {ready.error}
              </li>
            )}
          </ul>
        </Card>
        <Card>
          <p className="text-sm font-semibold">Feature flags</p>
          <p className="mt-3 text-sm text-ink-300">
            {totalFlags === null
              ? 'Unavailable (API unreachable)'
              : `${enabledFlags} of ${totalFlags} enabled`}
          </p>
        </Card>
      </section>
    </>
  );
}
