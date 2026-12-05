import { Card, PageHeader } from '@/components/ui';
import { adminFetch } from '@/lib/session';
import { AnnouncementForm } from './AnnouncementForm';
import { stopAnnouncement } from './actions';

interface Overview {
  announcements: {
    id: string;
    kind: string;
    title: string;
    audience: string;
    isActive: boolean;
    endsAt: string | null;
    dismissals: number;
  }[];
  referrals30d: { status: string; reason: string; n: number }[];
}

export default async function MarketingPage() {
  const res = await adminFetch<Overview>('/v1/admin/marketing');
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  return (
    <>
      <PageHeader
        title="Marketing"
        description="Announcements and campaigns shown in the app (needs the growth.announcements flag), and referral results."
      />
      <Card className="mb-6">
        <AnnouncementForm />
      </Card>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <p className="mb-3 text-sm font-semibold">Announcements</p>
          <ul className="divide-y divide-ink-800 text-sm">
            {res.data.announcements.map((a) => (
              <li key={a.id} className="flex items-center justify-between py-2">
                <span>
                  {a.title} · {a.kind} · {a.audience} · {a.dismissals} dismissed
                  {a.endsAt ? ` · until ${a.endsAt.slice(0, 10)}` : ''}
                </span>
                {a.isActive ? (
                  <form action={stopAnnouncement}>
                    <input type="hidden" name="id" value={a.id} />
                    <button className="text-xs underline">Stop</button>
                  </form>
                ) : (
                  <span className="text-xs text-ink-400">stopped</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold">Referrals, last 30 days</p>
          {res.data.referrals30d.length === 0 ? (
            <p className="text-sm text-ink-400">None yet.</p>
          ) : (
            <ul className="text-sm">
              {res.data.referrals30d.map((r) => (
                <li key={`${r.status}${r.reason}`}>
                  {r.status}
                  {r.reason ? ` (${r.reason.replaceAll('_', ' ')})` : ''}: {r.n}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
