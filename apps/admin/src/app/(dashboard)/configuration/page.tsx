import { Card, PageHeader } from '@/components/ui';
import { adminFetch, can, currentAdmin } from '@/lib/session';
import { toggleFlag } from './actions';

interface Flag {
  key: string;
  enabled: boolean;
  description: string;
  allowedCountries: string[];
}
interface Setting {
  key: string;
  value: unknown;
  description: string | null;
  isPublic: boolean;
}

export default async function Configuration() {
  const [res, me] = await Promise.all([
    adminFetch<{ flags: Flag[]; settings: Setting[] }>('/v1/admin/config'),
    currentAdmin(),
  ]);
  const writable = can(me, 'config:write');
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  return (
    <>
      <PageHeader
        title="Configuration"
        description="Feature flags and settings. Every change is logged with who made it and the old value."
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <p className="text-sm font-semibold">Feature flags</p>
          <ul className="mt-4 divide-y divide-ink-800 text-sm">
            {res.data.flags.map((f) => (
              <li key={f.key} className="flex items-center justify-between gap-4 py-3">
                <div>
                  <code className="text-ink-50">{f.key}</code>
                  <p className="text-xs text-ink-400">
                    {f.description}
                    {f.allowedCountries.length ? ` · only ${f.allowedCountries.join(', ')}` : ''}
                  </p>
                </div>
                {writable ? (
                  <form action={toggleFlag}>
                    <input type="hidden" name="key" value={f.key} />
                    <input type="hidden" name="enabled" value={String(!f.enabled)} />
                    <button
                      className={`rounded-full px-3 py-1 text-xs ${f.enabled ? 'bg-emerald-400/15 text-emerald-300' : 'bg-ink-700 text-ink-300'}`}
                      aria-label={`${f.enabled ? 'Turn off' : 'Turn on'} ${f.key}`}
                    >
                      {f.enabled ? 'On' : 'Off'}
                    </button>
                  </form>
                ) : (
                  <span className="text-xs text-ink-300">{f.enabled ? 'On' : 'Off'}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <p className="text-sm font-semibold">
            Settings (read-only here; change with SQL for now)
          </p>
          <ul className="mt-4 divide-y divide-ink-800 text-sm">
            {res.data.settings.map((s) => (
              <li key={s.key} className="py-3">
                <code className="text-ink-50">{s.key}</code>
                {s.isPublic ? <span className="ml-2 text-xs text-ink-400">public</span> : null}
                <p className="text-xs text-ink-400">{s.description}</p>
                <pre className="mt-1 overflow-x-auto text-xs text-ink-300">
                  {JSON.stringify(s.value)}
                </pre>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
