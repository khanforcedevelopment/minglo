import { Card, PageHeader, PhaseNotice } from '@/components/ui';
import { adminApi } from '@/lib/api';

export default async function Configuration() {
  const config = await adminApi.appConfig();
  return (
    <>
      <PageHeader
        title="Configuration"
        description="Branding, feature flags, limits and regional availability."
      />
      <div className="mb-6">
        <PhaseNotice phase={13}>
          Read-only in Phase 1. Editing requires admin sign-in, MFA and writes to the audit log.
        </PhaseNotice>
      </div>
      {config.ok ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <p className="text-sm font-semibold">Application</p>
            <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-ink-400">Name</dt>
              <dd>{config.data.appName}</dd>
              <dt className="text-ink-400">Tagline</dt>
              <dd>{config.data.tagline}</dd>
              <dt className="text-ink-400">Maintenance mode</dt>
              <dd>{config.data.maintenanceMode ? 'On' : 'Off'}</dd>
              <dt className="text-ink-400">Minimum app version</dt>
              <dd>{config.data.minimumSupportedAppVersion}</dd>
            </dl>
          </Card>
          <Card>
            <p className="text-sm font-semibold">Feature flags</p>
            <ul className="mt-4 divide-y divide-ink-800 text-sm">
              {Object.entries(config.data.features).map(([key, enabled]) => (
                <li key={key} className="flex items-center justify-between py-2">
                  <code className="text-ink-300">{key}</code>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs ${enabled ? 'bg-emerald-400/15 text-emerald-300' : 'bg-ink-700 text-ink-300'}`}
                  >
                    {enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : (
        <Card>
          <p className="text-sm text-red-300">Could not reach the API: {config.error}</p>
        </Card>
      )}
    </>
  );
}
