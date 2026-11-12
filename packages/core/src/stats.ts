import { z } from 'zod';
import type { Flow, Generation } from './flow';
import { outputStampMs, runFacts, runFactsSchema, stampOffsetHours, timingOf, type FactsContext, type RunFacts, type RunTiming } from './timing';

// One finished run, as the statistics count it.
export type StatsRun = { at: string; facts: RunFacts; runMs: number; cold?: boolean | undefined; approximate?: boolean | undefined };

const hourMs = 3_600_000;
const firstPath = (generation: Generation) => generation.assets.flatMap((asset) => (asset.type === 'text' ? [] : [asset.path]))[0];

// Requests Studio runs in its one queue (not an LLM's, an engine's or a frame).
const inStudio = (generation: Generation) => generation.request.target === undefined || generation.request.target === 'voice' || generation.request.target === 'music';

// A generation's timing: its own, or for one from before timings were recorded, worked out from the moment Studio
// named its output after (outputStampMs, which is when the job was queued), on the Spark's clock `offsetHours` from
// UTC. Studio renders one job at a time, so a job queued before another of `studioEnds` (ms) finished began no
// earlier than that. Approximate either way.
export function backfilledTiming(generation: Generation, offsetHours: number | null, studioEnds: readonly number[] = []): RunTiming {
  if (generation.timing !== undefined) return generation.timing;
  const finishedAt = generation.createdAt;
  const finished = Date.parse(finishedAt);
  const path = firstPath(generation);
  const stamp = path === undefined || offsetHours === null ? null : outputStampMs(path, new Date(finishedAt).getUTCFullYear());
  const queued = stamp === null || offsetHours === null ? null : stamp - offsetHours * hourMs;
  if (queued === null || queued > finished) return timingOf({ finishedAt, approximate: true });
  const before = inStudio(generation) ? studioEnds.filter((end) => end > queued && end < finished) : [];
  const started = Math.max(queued, ...before);
  return timingOf({ queuedAt: new Date(queued).toISOString(), startedAt: new Date(started).toISOString(), finishedAt, approximate: true });
}

// Every successful run in `flows` that took a known time, once each (a duplicated flow copies its generations: one
// output is one run). Frames are left out: taking one is not a render. An upscale's clip is read from the run that
// made it, a named size from `presets`.
export function runsOf(flows: readonly Flow[], presets?: FactsContext['presets']): StatsRun[] {
  const generations = flows.flatMap((flow) => flow.nodes.flatMap((node) => node.generations));
  const byPath = new Map(generations.flatMap((generation) => generation.assets.flatMap((asset) => (asset.type === 'text' ? [] : [[asset.path, generation] as const]))));
  const pairs = generations.flatMap((generation) => {
    const path = firstPath(generation);
    const stampMs = generation.timing === undefined && path !== undefined ? outputStampMs(path, new Date(generation.createdAt).getUTCFullYear()) : null;
    return stampMs === null ? [] : [{ stampMs, finishedMs: Date.parse(generation.createdAt) }];
  });
  const offset = stampOffsetHours(pairs);
  const studioEnds = generations.filter(inStudio).map((generation) => Date.parse(generation.createdAt));
  const factsOf = (generation: Generation, depth = 0): RunFacts => ({
    ...runFacts(generation.request, {
      presets,
      clip: (path) => {
        const made = byPath.get(path);
        return made === undefined || depth > 2 ? undefined : factsOf(made, depth + 1);
      },
    }),
    ...generation.facts,
  });
  const seen = new Set<string>();
  return generations.flatMap((generation) => {
    const key = firstPath(generation) ?? generation.id;
    if (generation.status !== 'ok' || seen.has(key)) return [];
    seen.add(key);
    const facts = factsOf(generation);
    const timing = backfilledTiming(generation, offset, studioEnds);
    if (facts.kind === 'frame' || facts.kind === 'trim' || timing.runMs === undefined) return [];
    return [{ at: timing.finishedAt, facts, runMs: timing.runMs, cold: timing.cold, approximate: timing.approximate }];
  });
}

// The value at fraction `q` of the sorted values (linear between neighbours); 0 for none.
export function quantile(values: readonly number[], q: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const position = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const below = Math.floor(position);
  const low = sorted[below] ?? 0;
  const high = sorted[Math.min(below + 1, sorted.length - 1)] ?? low;
  return Math.round(low + (high - low) * (position - below));
}

export const workClasses = ['video', 'picture', 'upscale', 'audio', 'llm', 'export'] as const;
export type WorkClass = (typeof workClasses)[number];
const classOf = (kind: string): WorkClass =>
  kind === 'scout' || kind === 'edit' ? 'picture' : kind === 'upscale' || kind === 'export' || kind === 'video' ? kind : kind === 'llm' || kind === 'llm-start' ? 'llm' : 'audio';

const megapixels = (width: number | undefined, height: number | undefined) => (width === undefined || height === undefined ? undefined : (width * height) / 1e6);
const tenths = (value: number) => Math.round(value * 10) / 10;
const sizeText = (width: number | undefined, height: number | undefined) => (width === undefined || height === undefined ? undefined : `${width}x${height}`);

// What a run's time is compared by: a key, its words, the amount of work the rate is counted per (`units` of `unit`),
// and its megapixels band. Video: band of 0.2 MP, length, inputs and passes. Pictures: band of 0.5 MP, edit or not.
// Upscale: its clip's size and length, and the scale. Audio: its length. LLM: an answer (or a start).
// `family`: the work without its size and length, which an estimate keeps (an edit is not a scout, an upscale keeps
// its scale, a clip its inputs).
export type Work = { key: string; family: string; label: string; units: number; unit: string; band?: number | undefined };
export function workOf(facts: RunFacts): Work {
  const kind = classOf(facts.kind);
  const mp = megapixels(facts.width, facts.height);
  if (kind === 'video') {
    const band = mp === undefined ? undefined : tenths(Math.max(0.2, Math.round(mp / 0.2) * 0.2));
    const seconds = facts.seconds === undefined ? undefined : tenths(facts.seconds);
    const mode = facts.audio ? 'from audio' : (facts.references ?? 0) > 0 ? 'references' : facts.first ? (facts.last ? 'first and last frame' : 'first frame') : facts.last ? 'last frame' : '';
    const parts = [band === undefined ? (facts.preset ?? 'size unknown') : `${band.toFixed(1)} MP`, seconds === undefined ? 'length unknown' : `${seconds} s`, mode, facts.steps === undefined ? '' : `${facts.steps} passes`];
    return { key: `video|${parts.join('|')}`, family: `video|${mode}|${facts.steps ?? ''}`, label: parts.filter(Boolean).join(' · '), units: seconds ?? 1, unit: seconds === undefined ? 'clip' : 'clip second', band };
  }
  if (kind === 'picture') {
    const band = mp === undefined ? undefined : Math.max(0.5, Math.round(mp * 2) / 2);
    const parts = [band === undefined ? 'source size' : `${band.toFixed(1)} MP`, facts.kind === 'edit' ? 'edit' : ''];
    return { key: `picture|${parts.join('|')}`, family: `picture|${facts.kind}`, label: parts.filter(Boolean).join(' · '), units: Math.max(1, facts.count ?? 1), unit: 'picture', band };
  }
  if (kind === 'upscale') {
    const { input } = facts;
    const target = facts.scale === undefined ? (facts.megapixels === undefined ? 'size unknown' : `to ${facts.megapixels} MP`) : `${facts.scale}x`;
    const seconds = input?.seconds === undefined ? undefined : tenths(input.seconds);
    const parts = [sizeText(input?.width, input?.height) ?? 'clip unknown', seconds === undefined ? '' : `${seconds} s`, target];
    return { key: `upscale|${parts.join('|')}`, family: `upscale|${target}`, label: parts.filter(Boolean).join(' · '), units: seconds ?? 1, unit: seconds === undefined ? 'clip' : 'clip second', band: megapixels(input?.width, input?.height) };
  }
  if (kind === 'llm') return facts.kind === 'llm-start' ? { key: 'llm|start', family: 'llm|start', label: 'start of the service', units: 1, unit: 'start' } : { key: 'llm|answer', family: 'llm|answer', label: 'one answer', units: 1, unit: 'answer' };
  const seconds = facts.seconds === undefined ? undefined : tenths(facts.seconds);
  const parts = [kind === 'export' ? sizeText(facts.width, facts.height) ?? '' : facts.kind, seconds === undefined ? 'any length' : `${seconds} s`];
  return { key: `${kind}|${parts.join('|')}`, family: `${kind}|${facts.kind}`, label: parts.filter(Boolean).join(' · '), units: seconds ?? 1, unit: seconds === undefined ? 'run' : kind === 'export' ? 'clip second' : 'audio second', band: mp };
}

const summarySchema = z.object({ runs: z.number().int().min(1), medianMs: z.number().min(0), p90Ms: z.number().min(0), rateMs: z.number().min(0) });
export type StatsSummary = z.infer<typeof summarySchema>;
// One engine doing one kind of work: all its runs, the warm ones (cold not known counts as warm) and the cold ones.
// `rateMs`: the median time per unit of work (a clip second, a picture, an answer). `facts`: the newest run's.
export const statsGroupSchema = z.object({
  engine: z.string(),
  kind: z.enum(workClasses),
  work: z.string(),
  label: z.string(),
  unit: z.string(),
  band: z.number().optional(),
  facts: runFactsSchema,
  reference: z.boolean(),
  approximate: z.number().int().min(0),
  first: z.string(),
  last: z.string(),
  all: summarySchema,
  warm: summarySchema.nullable(),
  cold: summarySchema.nullable(),
});
export type StatsGroup = z.infer<typeof statsGroupSchema>;

// `GET /app-api/stats`: groups of our runs, and of the reference measurements (referenceRuns.ts).
export const statsResponseSchema = z.object({ runs: z.array(statsGroupSchema), reference: z.array(statsGroupSchema), at: z.string() });
export type StatsResponse = z.infer<typeof statsResponseSchema>;

function summary(runs: readonly StatsRun[], units: (run: StatsRun) => number): StatsSummary | null {
  if (runs.length === 0) return null;
  const times = runs.map((run) => run.runMs);
  return { runs: runs.length, medianMs: quantile(times, 0.5), p90Ms: quantile(times, 0.9), rateMs: quantile(runs.map((run) => run.runMs / units(run)), 0.5) };
}

// Groups `runs` by engine and work, ordered by engine, then work class, then band and length.
export function statsOf(runs: readonly StatsRun[], reference = false): StatsGroup[] {
  const groups = new Map<string, { work: Work; runs: StatsRun[] }>();
  for (const run of runs) {
    const work = workOf(run.facts);
    const key = `${run.facts.engine}\u0000${work.key}`;
    const group = groups.get(key);
    groups.set(key, { work, runs: [...(group?.runs ?? []), run] });
  }
  return [...groups.values()]
    .map(({ work, runs: grouped }) => {
      const ordered = grouped.toSorted((a, b) => a.at.localeCompare(b.at));
      const units = (run: StatsRun) => workOf(run.facts).units;
      const newest = ordered.at(-1) ?? grouped[0];
      const all = summary(ordered, units);
      if (newest === undefined || all === null) return null;
      return {
        engine: newest.facts.engine,
        kind: classOf(newest.facts.kind),
        work: work.key,
        label: work.label,
        unit: work.unit,
        ...(work.band === undefined ? {} : { band: work.band }),
        facts: newest.facts,
        reference,
        approximate: ordered.filter((run) => run.approximate === true).length,
        first: ordered[0]?.at ?? newest.at,
        last: newest.at,
        all,
        warm: summary(ordered.filter((run) => run.cold !== true), units),
        cold: summary(ordered.filter((run) => run.cold === true), units),
      };
    })
    .filter((group) => group !== null)
    .toSorted((a, b) =>
      a.engine.localeCompare(b.engine) ||
      workClasses.indexOf(a.kind) - workClasses.indexOf(b.kind) ||
      (a.band ?? 0) - (b.band ?? 0) ||
      (a.facts.seconds ?? 0) - (b.facts.seconds ?? 0) ||
      a.label.localeCompare(b.label),
    );
}

// What is shown: each group of our runs, and each reference group no run of ours matches.
export function shownGroups(stats: StatsResponse): StatsGroup[] {
  const ours = new Set(stats.runs.map((group) => `${group.engine}\u0000${group.work}`));
  return [...stats.runs, ...stats.reference.filter((group) => !ours.has(`${group.engine}\u0000${group.work}`))].toSorted(
    (a, b) => a.engine.localeCompare(b.engine) || workClasses.indexOf(a.kind) - workClasses.indexOf(b.kind) || (a.band ?? 0) - (b.band ?? 0) || (a.facts.seconds ?? 0) - (b.facts.seconds ?? 0),
  );
}

// How long `facts` should take: the warm median of the group doing the same work, else the rate of the engine's
// nearest group doing that kind of work (closest in megapixels, then length) times the work asked. `runs`: how many
// runs it rests on; `exact`: the same work was measured. Null when the engine has none.
export type Estimate = { ms: number; runs: number; exact: boolean; reference: boolean };
export function estimateOf(groups: readonly StatsGroup[], facts: RunFacts): Estimate | null {
  const work = workOf(facts);
  const kind = classOf(facts.kind);
  const mine = groups.filter((group) => group.engine === facts.engine && group.kind === kind);
  const exact = mine.find((group) => group.work === work.key);
  if (exact !== undefined) {
    const shown = exact.warm ?? exact.all;
    return { ms: shown.medianMs, runs: shown.runs, exact: true, reference: exact.reference };
  }
  const alike = mine.filter((group) => {
    const theirs = workOf(group.facts);
    return theirs.family === work.family && theirs.unit === work.unit;
  });
  const distance = (group: StatsGroup) =>
    (group.band !== undefined && work.band !== undefined ? Math.abs(Math.log(group.band / work.band)) : 10) + Math.abs((group.facts.seconds ?? 0) - (facts.seconds ?? 0)) / 100;
  const nearest = alike.toSorted((a, b) => distance(a) - distance(b))[0];
  if (nearest === undefined) return null;
  const shown = nearest.warm ?? nearest.all;
  return { ms: Math.round(shown.rateMs * work.units), runs: shown.runs, exact: false, reference: nearest.reference };
}

// An estimate from our runs, else from the reference measurements.
export const estimateFrom = (stats: StatsResponse, facts: RunFacts): Estimate | null => estimateOf(stats.runs, facts) ?? estimateOf(stats.reference, facts);

// A duration in words: "40 s", "about 4 min", "about 1 h 10 min".
export function durationText(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 90) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
