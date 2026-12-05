import { Card, PageHeader, StatusDot } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { adminFetch } from '@/lib/session';

const KPIS = [
  ['totalUsers', 'Registered users'],
  ['newUsers24h', 'New registrations (24h)'],
  ['activeUsers24h', 'Active users (24h)'],
  ['activeMemberships', 'Active memberships'],
  ['openReports', 'Open reports'],
  ['restrictedUsers', 'Suspended or banned'],
] as const;

export default async function Overview() {
  const [stats, health, ready, config] = await Promise.all([
    adminFetch<Record<string, number>>('/v1/admin/dashboard'),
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
      {!stats.ok ? (
        <p className="mb-6 text-sm text-red-400">Metrics unavailable: {stats.message}</p>
      ) : null}

      <section
        aria-label="Key metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {KPIS.map(([key, label]) => (
          <Card key={key}>
            <p className="text-xs uppercase tracking-wider text-ink-400">{label}</p>
            <p className="mt-3 text-3xl font-bold">
              {stats.ok ? (stats.data[key] ?? 0).toLocaleString('en') : '—'}
            </p>
            <p className="mt-1 text-xs text-ink-400">Real accounts only (dev data excluded)</p>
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
