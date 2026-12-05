import { Card, PageHeader } from '@/components/ui';
import { adminFetch } from '@/lib/session';
import { ExperimentForm } from './ExperimentForm';
import { setExperiment } from './actions';

interface Experiment {
  key: string;
  description: string;
  variants: { key: string; weight: number }[];
  traffic: number;
  status: string;
  exposures: Record<string, number>;
}

export default async function ExperimentsPage() {
  const res = await adminFetch<{ items: Experiment[] }>('/v1/admin/experiments');
  if (!res.ok) return <p className="text-sm text-red-400">{res.message}</p>;
  return (
    <>
      <PageHeader
        title="Experiments"
        description="A/B tests. Members always get the same variant; exposures are counted once. Needs the analytics.experiments flag. Never test prices or safety rules."
      />
      <Card className="mb-6">
        <ExperimentForm />
      </Card>
      <div className="space-y-3">
        {res.data.items.map((e) => (
          <Card key={e.key} className="flex flex-wrap items-center justify-between gap-4 text-sm">
            <div>
              <p className="font-semibold">
                <code>{e.key}</code> · {e.status} · {e.traffic}% of members
              </p>
              <p className="text-ink-300">{e.description}</p>
              <p className="mt-1 text-xs text-ink-400">
                {e.variants
                  .map((v) => `${v.key} (${v.weight}): ${e.exposures[v.key] ?? 0} exposed`)
                  .join(' · ')}
              </p>
            </div>
            {e.status !== 'stopped' ? (
              <form action={setExperiment}>
                <input type="hidden" name="key" value={e.key} />
                <button
                  name="op"
                  value={e.status === 'draft' ? 'start' : 'stop'}
                  className="rounded-full border border-ink-700 px-4 py-1.5 text-xs"
                >
                  {e.status === 'draft' ? 'Start' : 'Stop'}
                </button>
              </form>
            ) : null}
          </Card>
        ))}
      </div>
    </>
  );
}
