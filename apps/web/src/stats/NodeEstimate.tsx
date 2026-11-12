import { durationText, estimateFrom, type RunFacts } from '@spark-flow/core';
import { useRunStats } from '../api/stats';

// A quiet "about 4 min, from 3 runs" in a node's params bar, from our own run times (or the reference
// measurements); nothing when there is none for this engine.
export function NodeEstimate({ facts }: { facts: RunFacts | null }) {
  const stats = useRunStats().data;
  const estimate = stats && facts ? estimateFrom(stats, facts) : null;
  if (estimate === null) return null;
  const from = estimate.reference ? 'from reference measurements' : `from ${estimate.runs} run${estimate.runs === 1 ? '' : 's'}`;
  return (
    <span className="px-2 text-[13px] text-fg-subtle" title={estimate.exact ? `Median of the same work, ${from}` : `Scaled from the nearest size measured, ${from}`}>
      about {durationText(estimate.ms)}, {from}
    </span>
  );
}
