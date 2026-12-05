import { Card } from '@/components/ui';
import { adminFetch, can, type AdminMe } from '@/lib/session';
import { terminateLive } from './actions';

interface Stream {
  id: string;
  hostId: string;
  title: string;
  viewers: number;
  startedAt: string;
  flaggedAt: string | null;
  reports: number;
}

export async function LiveNow({ me }: { me: AdminMe | null }) {
  if (!can(me, 'content:moderate')) return null;
  const res = await adminFetch<{ items: Stream[] }>('/v1/admin/content/live');
  if (!res.ok || res.data.items.length === 0) return null;
  return (
    <Card className="mb-8">
      <p className="mb-3 text-sm font-semibold">Live now</p>
      <ul className="divide-y divide-ink-800 text-sm">
        {res.data.items.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span>
              {s.flaggedAt ? <span className="mr-2 text-red-300">Flagged</span> : null}
              {s.title} · {s.viewers} watching · {s.reports} report(s)
            </span>
            {can(me, 'live:terminate') ? (
              <form action={terminateLive} className="flex gap-2">
                <input type="hidden" name="id" value={s.id} />
                <input
                  name="reason"
                  required
                  minLength={3}
                  maxLength={500}
                  placeholder="Reason"
                  className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-1.5 text-xs"
                />
                <button className="rounded-full border border-red-400/60 px-3 py-1 text-xs text-red-300">
                  End stream now
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
