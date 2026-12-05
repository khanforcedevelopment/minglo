import { notFound } from 'next/navigation';
import { Card, PageHeader } from '@/components/ui';
import { adminFetch, can, currentAdmin } from '@/lib/session';
import { ModerateForm } from './ModerateForm';

interface Detail {
  id: string;
  email: string | null;
  status: string;
  displayName: string | null;
  country: string | null;
  city: string | null;
  createdAt: string;
  lastActiveAt: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  reportsAgainst: number;
  isSynthetic: boolean;
  suspensions: {
    kind: string;
    reasonCode: string;
    endsAt: string | null;
    liftedAt: string | null;
    created_at: string;
  }[];
}

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [res, me] = await Promise.all([
    adminFetch<Detail>(`/v1/admin/users/${id}`),
    currentAdmin(),
  ]);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return <p className="text-sm text-red-400">{res.message}</p>;
  }
  const u = res.data;
  const facts: [string, string][] = [
    ['Email', u.email ?? '—'],
    ['Status', u.status.replace('_', ' ')],
    ['Country', [u.city, u.country].filter(Boolean).join(', ') || '—'],
    ['Joined', u.createdAt.slice(0, 10)],
    ['Last active', u.lastActiveAt?.slice(0, 16).replace('T', ' ') ?? '—'],
    [
      'Verified',
      [u.emailVerified && 'email', u.phoneVerified && 'phone'].filter(Boolean).join(', ') || 'no',
    ],
    ['Reports against', String(u.reportsAgainst)],
  ];
  return (
    <>
      <PageHeader
        title={`${u.displayName ?? '(no profile)'}${u.isSynthetic && !u.displayName?.includes('(Dev)') ? ' (Dev)' : ''}`}
        description={u.id}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <dl className="grid grid-cols-2 gap-y-3 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-400">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <p className="mb-3 text-sm font-semibold">History</p>
          {u.suspensions.length === 0 ? (
            <p className="text-sm text-ink-400">No suspensions or bans.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {u.suspensions.map((s) => (
                <li key={s.created_at}>
                  {s.kind} · {s.reasonCode} · {s.created_at.slice(0, 10)}
                  {s.liftedAt ? ' · lifted' : s.endsAt ? ` · until ${s.endsAt.slice(0, 10)}` : ''}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {can(me, 'users:suspend') ? (
        <Card className="mt-4">
          <p className="mb-3 text-sm font-semibold">
            Actions (signed out everywhere at once, logged)
          </p>
          <ModerateForm
            id={u.id}
            restricted={u.status === 'suspended' || u.status === 'banned'}
            canBan={can(me, 'users:ban')}
          />
        </Card>
      ) : null}
    </>
  );
}
