import Link from 'next/link';
import { Card, PageHeader } from '@/components/ui';
import { adminFetch } from '@/lib/session';

interface Analytics {
  days: number;
  funnel: { name: string; people: number }[];
  daily: { day: string; signups: number; lastSeen: number }[];
  day7Retention: { cohort: number; retained: number };
}

const LABELS: Record<string, string> = {
  'app.opened': 'Opened the app',
  'onboarding.started': 'Started onboarding',
  'onboarding.completed': 'Finished onboarding',
  'signup.method_selected': 'Chose a sign-up method',
  'signup.completed': 'Signed up',
  'profile.photo_added': 'Added a photo',
};

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const { days } = await searchParams;
  const res = await adminFetch<Analytics>(`/v1/admin/analytics?days=${days === '30' ? 30 : 14}`);
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  const d = res.data;
  const top = d.funnel[0]?.people ?? 0;
  const r = d.day7Retention;
  return (
    <>
      <PageHeader
        title="Analytics"
        description="Aggregates only. Onboarding events need the analytics.onboarding flag; dev accounts are left out."
      >
        <div className="flex gap-3 text-sm">
          <Link
            href="/analytics"
            className={d.days === 14 ? 'font-semibold underline' : 'text-ink-300'}
          >
            14 days
          </Link>
          <Link
            href="/analytics?days=30"
            className={d.days === 30 ? 'font-semibold underline' : 'text-ink-300'}
          >
            30 days
          </Link>
        </div>
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <p className="mb-3 text-sm font-semibold">Onboarding funnel (people)</p>
          <table className="w-full text-sm">
            <tbody>
              {d.funnel.map((s) => (
                <tr key={s.name} className="border-t border-ink-800">
                  <td className="py-2">{LABELS[s.name] ?? s.name}</td>
                  <td className="py-2 text-right tabular-nums">{s.people.toLocaleString('en')}</td>
                  <td className="w-20 py-2 text-right tabular-nums text-ink-400">
                    {top ? `${Math.round((s.people / top) * 100)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-sm">
            Day-7 retention:{' '}
            <span className="font-semibold">
              {r.cohort ? `${Math.round((r.retained / r.cohort) * 100)}%` : '—'}
            </span>{' '}
            <span className="text-ink-400">
              ({r.retained} of {r.cohort} who joined 7–14 days ago)
            </span>
          </p>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold">By day</p>
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-ink-400">
              <tr>
                <th className="py-1 text-left font-medium">Day</th>
                <th className="py-1 text-right font-medium">Sign-ups</th>
                <th className="py-1 text-right font-medium">Last seen that day</th>
              </tr>
            </thead>
            <tbody>
              {d.daily.map((row) => (
                <tr key={row.day} className="border-t border-ink-800">
                  <td className="py-1.5">{String(row.day).slice(0, 10)}</td>
                  <td className="py-1.5 text-right tabular-nums">{row.signups}</td>
                  <td className="py-1.5 text-right tabular-nums">{row.lastSeen}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}
