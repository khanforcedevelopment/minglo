import Link from 'next/link';
import { Card, EmptyPanel, PageHeader } from '@/components/ui';
import { adminFetch, currentAdmin } from '@/lib/session';
import { ContentQueue } from './ContentQueue';
import { LiveNow } from './LiveNow';
import { decideReport } from './actions';

interface Report {
  id: string;
  reportedId: string;
  reason: string;
  details: string | null;
  context: string;
  status: string;
  createdAt: string;
  totalAgainst: number;
}

export default async function ModerationPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { cursor } = await searchParams;
  const me = await currentAdmin();
  const res = await adminFetch<{ items: Report[]; nextCursor: string | null }>(
    `/v1/admin/reports${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
  );
  return (
    <>
      <PageHeader
        title="Moderation"
        description="Photos, verification selfies, held-back posts and member reports. Every decision is logged."
      />
      <LiveNow me={me} />
      <ContentQueue me={me} />
      <h2 className="mb-3 text-lg font-semibold">Member reports</h2>
      {!res.ok ? (
        <p className="text-sm text-red-400">{res.message}</p>
      ) : res.data.items.length === 0 ? (
        <EmptyPanel title="Queue is empty" body="No open reports right now." />
      ) : (
        <div className="space-y-3">
          {res.data.items.map((r) => (
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-4">
              <div className="text-sm">
                <p className="font-semibold">
                  {r.reason.replaceAll('_', ' ')} · {r.context}
                  {r.status === 'reviewing' ? ' · in review' : ''}
                </p>
                <p className="mt-1 text-ink-300">{r.details ?? 'No details given.'}</p>
                <p className="mt-1 text-xs text-ink-400">
                  {r.createdAt.slice(0, 16).replace('T', ' ')} ·{' '}
                  <Link href={`/users/${r.reportedId}`} className="underline">
                    reported member
                  </Link>{' '}
                  · {r.totalAgainst} report(s) in total
                </p>
              </div>
              <form action={decideReport} className="flex gap-2">
                <input type="hidden" name="id" value={r.id} />
                {(['reviewing', 'actioned', 'dismissed'] as const).map((s) => (
                  <button
                    key={s}
                    name="status"
                    value={s}
                    className="rounded-full border border-ink-700 px-3 py-1.5 text-xs hover:bg-ink-800"
                  >
                    {s === 'reviewing' ? 'Start review' : s === 'actioned' ? 'Actioned' : 'Dismiss'}
                  </button>
                ))}
              </form>
            </Card>
          ))}
        </div>
      )}
      {res.ok && res.data.nextCursor ? (
        <Link
          href={`/moderation?cursor=${res.data.nextCursor}`}
          className="mt-4 inline-block text-sm underline"
        >
          Next page
        </Link>
      ) : null}
    </>
  );
}
