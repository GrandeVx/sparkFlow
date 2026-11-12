import { shownGroups, type StatsGroup, type StatsResponse, type WorkClass } from '@spark-flow/core';
import { useRunStats } from '../api/stats';
import { EstimateLine } from '../stats/EstimateLine';
import { StatsTable } from '../stats/StatsTable';

export type ModelRuns = { stats: StatsResponse; groups: StatsGroup[] };

// The run statistics of a model: its engines' groups of `kind`, when we have run it here at least once.
export function useModelRuns(kind: WorkClass | undefined, engines: readonly string[]): ModelRuns | null {
  const stats = useRunStats().data;
  if (stats === undefined || kind === undefined) return null;
  const mine = (group: StatsGroup) => group.kind === kind && engines.includes(group.engine);
  if (!stats.runs.some(mine)) return null;
  return { stats, groups: shownGroups(stats).filter(mine) };
}

// The face's line: "About 4 min for a 10 s clip at 1280x704 (from 3 runs)".
export const RunsLine = ({ runs }: { runs: ModelRuns }) => <EstimateLine stats={runs.stats} groups={runs.groups} />;

// The details' table, one row per kind of work.
export const RunsTable = ({ runs }: { runs: ModelRuns }) => (
  <div className="-mx-3">
    <StatsTable groups={runs.groups} />
  </div>
);
