import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { useFlag } from './social';

const exposed = new Set<string>();

/**
 * The member's variant in an A/B experiment, or `fallback` while loading, when
 * experiments are off or the experiment is not running. The exposure is
 * recorded once, when a screen actually uses the variant.
 */
export function useExperiment(key: string, fallback = 'control'): string {
  const on = useFlag('analytics.experiments');
  const q = useQuery({
    queryKey: ['experiments'],
    queryFn: api.experiments.assignments,
    enabled: on,
    staleTime: 30 * 60_000,
  });
  const variant = (on && q.data?.assignments[key]) || fallback;
  const assigned = on && q.data?.assignments[key] !== undefined;
  const sent = useRef(false);
  useEffect(() => {
    if (!assigned || sent.current || exposed.has(key)) return;
    sent.current = true;
    exposed.add(key);
    api.experiments.expose(key).catch(() => exposed.delete(key));
  }, [assigned, key]);
  return variant;
}
