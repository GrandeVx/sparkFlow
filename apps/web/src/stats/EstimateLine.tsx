import { durationText, estimateFrom, type StatsGroup, type StatsResponse } from '@spark-flow/core';
import { commonCases } from './commonCases';

// "About 4 min for a 10 s clip at 1280x704 (from 3 runs)": an engine's common case, from our runs or else the
// reference measurements. Nothing when none can be estimated.
export function EstimateLine({ stats, groups }: { stats: StatsResponse; groups: readonly StatsGroup[] }) {
  const lines = commonCases(groups).flatMap(({ facts, words }) => {
    const estimate = estimateFrom(stats, facts);
    return estimate === null ? [] : [{ words, estimate }];
  });
  return lines.map(({ words, estimate }) => (
    <p key={words} className="text-[13px] text-fg-muted">
      About {durationText(estimate.ms)} for {words}
      <span className="text-fg-subtle">
        {' '}
        ({estimate.reference ? 'from reference measurements' : `from ${estimate.runs} run${estimate.runs === 1 ? '' : 's'}`}
        {estimate.exact ? '' : ', scaled'})
      </span>
    </p>
  ));
}
