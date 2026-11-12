import { shownGroups, type StatsGroup } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { capabilitiesQuery, useLlmProviders, useVideoEngines } from '../api/studio';
import { useRunStats } from '../api/stats';
import { engineLabel } from './engineLabel';
import { EstimateLine } from './EstimateLine';
import { StatsTable } from './StatsTable';

// How long each model takes on this Spark, from the runs made here: a card per model with its estimate line and
// table. Reference measurements fill in work no run of ours did.
export function StatsSection() {
  const stats = useRunStats();
  const caps = useQuery(capabilitiesQuery).data;
  const engines = useVideoEngines();
  const providers = useLlmProviders();
  if (stats.error) return <p className="text-[13px] text-danger">The run times could not be read: {stats.error.message}</p>;
  if (!stats.data) return <p className="text-sm text-fg-subtle">Reading the run times…</p>;
  // A card per engine and kind of work: `h3` is a video quality and an upscale method.
  const byEngine = shownGroups(stats.data).reduce<Map<string, StatsGroup[]>>((map, group) => {
    const key = `${group.kind}|${group.engine}`;
    return new Map([...map, [key, [...(map.get(key) ?? []), group]]]);
  }, new Map());
  const models = [...byEngine].map(([key, groups]) => {
    const [kind = '', engine = ''] = key.split('|');
    return { engine: key, label: engineLabel(engine, kind, { caps, engines, providers }), groups };
  });
  return (
    <div className="flex flex-col gap-4">
      {models.map(({ engine, label, groups }) => (
        <section key={engine} className="rounded-node border border-line bg-node py-3">
          <div className="px-3 pb-2">
            <h2 className="text-[15px] font-medium text-fg">{label}</h2>
            <EstimateLine stats={stats.data} groups={groups} />
          </div>
          <StatsTable groups={groups} />
        </section>
      ))}
    </div>
  );
}
