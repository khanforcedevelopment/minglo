/* eslint-disable @next/next/no-img-element -- short-lived signed URLs, not optimizable */
import { Card } from '@/components/ui';
import { adminFetch, can, type AdminMe } from '@/lib/session';
import { decideContent } from './actions';

interface Queue {
  photos: { id: string; userId: string; url: string | null; duplicateAccounts: number }[];
  verifications: {
    id: string;
    userId: string;
    pose: string | null;
    selfieUrl: string | null;
    profilePhotoUrl: string | null;
  }[];
  posts: { id: string; authorId: string; kind: string; body: string | null; reportCount: number }[];
}

function Decide({ kind, id }: { kind: string; id: string }) {
  return (
    <form action={decideContent} className="mt-2 flex gap-2">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <button
        name="approved"
        value="true"
        className="rounded-full border border-emerald-400/60 px-3 py-1 text-xs"
      >
        Approve
      </button>
      <button
        name="approved"
        value="false"
        className="rounded-full border border-red-400/60 px-3 py-1 text-xs"
      >
        Reject
      </button>
    </form>
  );
}

export async function ContentQueue({ me }: { me: AdminMe | null }) {
  if (!can(me, 'content:moderate')) return null;
  const res = await adminFetch<Queue>('/v1/admin/content/queue');
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  const q = res.data;
  return (
    <div className="mb-8 grid gap-4 xl:grid-cols-3">
      <Card>
        <p className="mb-3 text-sm font-semibold">Photos waiting ({q.photos.length})</p>
        <div className="grid grid-cols-2 gap-3">
          {q.photos.map((p) => (
            <div key={p.id}>
              {p.url ? (
                <img
                  src={p.url}
                  alt="Pending profile photo"
                  className="aspect-square w-full rounded-xl object-cover"
                />
              ) : null}
              {p.duplicateAccounts ? (
                <p className="mt-1 text-xs text-amber-300">
                  Also on {p.duplicateAccounts} other account(s)
                </p>
              ) : null}
              <Decide kind="photos" id={p.id} />
            </div>
          ))}
        </div>
      </Card>
      {can(me, 'verification:review') ? (
        <Card>
          <p className="mb-3 text-sm font-semibold">
            Verification selfies ({q.verifications.length})
          </p>
          <ul className="space-y-4">
            {q.verifications.map((v) => (
              <li key={v.id}>
                <p className="text-xs text-ink-400">
                  Asked pose: {v.pose?.replaceAll('_', ' ') ?? '—'}
                </p>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {v.selfieUrl ? (
                    <img
                      src={v.selfieUrl}
                      alt="Selfie"
                      className="aspect-square rounded-xl object-cover"
                    />
                  ) : null}
                  {v.profilePhotoUrl ? (
                    <img
                      src={v.profilePhotoUrl}
                      alt="Profile photo"
                      className="aspect-square rounded-xl object-cover"
                    />
                  ) : null}
                </div>
                <Decide kind="verifications" id={v.id} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card>
        <p className="mb-3 text-sm font-semibold">Posts held back ({q.posts.length})</p>
        <ul className="space-y-3 text-sm">
          {q.posts.map((p) => (
            <li key={p.id}>
              <p>{p.body ?? `(${p.kind})`}</p>
              <p className="text-xs text-ink-400">{p.reportCount} report(s)</p>
              <Decide kind="posts" id={p.id} />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
