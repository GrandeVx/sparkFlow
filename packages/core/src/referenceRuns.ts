import { statsOf, type StatsGroup } from './stats';
import type { RunFacts } from './timing';

// Measurements made by hand on this Spark before runs were timed, kept apart from our own runs: the Stats section
// shows them, labelled, where no run of ours did the same work. `cold`: true for the first run after the engine was
// loaded, false for one after it, absent when it was not noted. Dates are the day of the measurement as the commit
// history records it.
export type ReferenceRun = { date: string; label: string; facts: RunFacts; runMs: number; cold?: boolean; note?: string };

const ltx = (width: number | undefined, height: number | undefined, frames: number, extra: Partial<RunFacts> = {}): RunFacts => ({
  kind: 'video',
  engine: 'ltx25',
  ...(width === undefined || height === undefined ? {} : { width, height }),
  frames,
  seconds: (frames - 1) / 24,
  ...extra,
});
const s = (seconds: number) => seconds * 1000;

export const referenceRuns: readonly ReferenceRun[] = [
  { date: '2026-11-11', label: 'LTX-2.5 community fp8', facts: ltx(1024, 576, 49), runMs: s(66), cold: true },
  { date: '2026-11-11', label: 'LTX-2.5 community fp8', facts: ltx(1024, 576, 49), runMs: s(40), cold: false, note: 'about 40 s' },
  { date: '2026-11-11', label: 'LTX-2.5 community fp8', facts: ltx(1280, 704, 121), runMs: s(108), cold: false },
  { date: '2026-11-11', label: 'LTX-2.5 community fp8', facts: ltx(1280, 704, 121), runMs: s(132), note: 'through the app, with sending and saving' },
  { date: '2026-11-12', label: 'LTX-2.5 community fp8', facts: ltx(1280, 704, 241), runMs: s(236) },
  { date: '2026-11-12', label: 'LTX-2.5 community fp8', facts: ltx(1280, 704, 481), runMs: s(629) },
  { date: '2026-11-12', label: 'LTX-2.5 community fp8', facts: ltx(1024, 576, 121, { first: true }), runMs: s(86), note: 'image to video' },
  { date: '2026-11-12', label: 'LTX-2.5 community fp8', facts: ltx(undefined, undefined, 57, { audio: true }), runMs: s(44), note: 'driven by an audio' },
  { date: '2026-11-11', label: 'FastH3', facts: { kind: 'video', engine: 'fh8', width: 1664, height: 928, steps: 10, frames: 124, seconds: 5 }, runMs: s(446), cold: true },
  { date: '2026-11-11', label: 'ReCaVSR', facts: { kind: 'upscale', engine: 'recavsr', scale: 2, input: { width: 864, height: 480, seconds: 5 } }, runMs: s(29) },
  { date: '2026-11-12', label: 'ReCaVSR', facts: { kind: 'upscale', engine: 'recavsr', scale: 4, input: { width: 1280, height: 704, seconds: 5 } }, runMs: s(162) },
  { date: '2026-11-11', label: 'H3 Upscaler', facts: { kind: 'upscale', engine: 'h3', megapixels: 1, input: { width: 864, height: 480, seconds: 5 } }, runMs: s(200) },
  { date: '2026-11-11', label: 'MiniMax H3 Image', facts: { kind: 'scout', engine: 'minimax-h3-image', width: 2048, height: 2048, count: 1 }, runMs: s(39) },
  { date: '2026-11-11', label: 'MiniMax H3 Image', facts: { kind: 'scout', engine: 'minimax-h3-image', width: 4096, height: 2304, count: 1 }, runMs: s(47) },
  { date: '2026-11-11', label: 'MiniMax H3 Image', facts: { kind: 'scout', engine: 'minimax-h3-image', width: 4096, height: 4096, count: 1 }, runMs: s(90) },
  { date: '2026-11-11', label: 'MiniMax H3 Image', facts: { kind: 'edit', engine: 'minimax-h3-image', width: 2048, height: 2048, count: 1, references: 1 }, runMs: s(48) },
  { date: '2026-11-11', label: 'Qwen3.8', facts: { kind: 'llm', engine: 'qwen38' }, runMs: s(6) },
  { date: '2026-11-11', label: 'Qwen3.8', facts: { kind: 'llm-start', engine: 'qwen38' }, runMs: s(150), cold: true },
  { date: '2026-11-10', label: 'Qwen 2.1 Turbo', facts: { kind: 'scout', engine: 'qwen', width: 1344, height: 768, count: 1 }, runMs: s(20), note: 'about 20 s' },
  { date: '2026-11-11', label: 'MiniMax H3 Ref2VA', facts: { kind: 'video', engine: 'ref2va', width: 864, height: 480, seconds: 5, references: 1 }, runMs: s(420), note: 'about 420 s at 20 passes' },
];

// The reference measurements, grouped as our runs are.
export const referenceStats = (): StatsGroup[] =>
  statsOf(referenceRuns.map((run) => ({ at: `${run.date}T12:00:00.000Z`, facts: run.facts, runMs: run.runMs, cold: run.cold })), true);
