import type { ReactNode } from 'react';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-ink-700 bg-ink-850 p-5 ${className}`}>
      {children}
    </div>
  );
}

export function StatusDot({
  status,
}: {
  status: 'up' | 'down' | 'degraded' | 'not_configured' | 'unknown';
}) {
  const color =
    status === 'up' ? 'bg-emerald-400' : status === 'down' ? 'bg-red-400' : 'bg-amber-400';
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${color}`} aria-hidden />;
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 text-sm text-ink-300">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function PhaseNotice({ phase, children }: { phase: number; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-brand-purple/40 bg-brand-purple/10 px-4 py-3 text-sm text-ink-300">
      <span className="mr-2 rounded-md bg-brand-purple/30 px-2 py-0.5 text-xs font-semibold text-ink-50">
        Phase {phase}
      </span>
      {children}
    </div>
  );
}

export function EmptyPanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-700 px-6 py-16 text-center">
      <div className="brand-gradient mb-4 h-12 w-12 rounded-2xl opacity-80" aria-hidden />
      <p className="font-semibold">{title}</p>
      <p className="mt-1 max-w-md text-sm text-ink-400">{body}</p>
    </div>
  );
}
