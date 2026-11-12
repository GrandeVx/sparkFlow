import { durationText, type StatsGroup, type StatsSummary } from '@spark-flow/core';

const cell = 'px-3 py-1.5 text-right tabular-nums';
const coldWarm = (cold: StatsSummary | null, warm: StatsSummary | null) =>
  cold === null ? '—' : `cold ${durationText(cold.medianMs)} · warm ${warm === null ? '—' : durationText(warm.medianMs)}`;

// One model's runs, one row per kind of work: how many, the median and p90 time, cold against warm when a cold run
// was told apart. Reference measurements and approximate times say so. Placed on its own (a model card can hold one).
export function StatsTable({ groups }: { groups: readonly StatsGroup[] }) {
  return (
    <table className="w-full table-fixed text-[13px]">
      <thead className="text-fg-subtle">
        <tr>
          <th className="w-[46%] px-3 py-1.5 text-left font-normal">Work</th>
          <th className={`${cell} font-normal`}>Runs</th>
          <th className={`${cell} font-normal`}>Median</th>
          <th className={`${cell} font-normal`}>p90</th>
          <th className={`${cell} w-[22%] font-normal`}>Cold / warm</th>
        </tr>
      </thead>
      <tbody className="text-fg">
        {groups.map((group) => (
          <tr key={`${group.engine}|${group.work}|${String(group.reference)}`} className="border-t border-line">
            <td className="px-3 py-1.5">
              {group.label}
              {group.reference && <span className="ml-2 text-xs text-fg-subtle">reference, {group.last.slice(0, 10)}</span>}
              {group.approximate > 0 && (
                <span className="ml-2 text-xs text-fg-subtle" title="Timed afterwards from when Studio named the output, not measured">
                  {group.approximate === group.all.runs ? 'approximate' : `${group.approximate} approximate`}
                </span>
              )}
            </td>
            <td className={cell}>{group.all.runs}</td>
            <td className={cell}>{durationText(group.all.medianMs)}</td>
            <td className={cell}>{group.all.runs > 1 ? durationText(group.all.p90Ms) : '—'}</td>
            <td className={`${cell} text-fg-muted`}>{coldWarm(group.cold, group.warm)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
