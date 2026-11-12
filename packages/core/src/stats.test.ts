import { describe, expect, it } from 'vitest';
import { flow, node } from './fixtures';
import type { Generation } from './flow';
import { referenceStats } from './referenceRuns';
import { durationText, estimateFrom, estimateOf, quantile, runsOf, shownGroups, statsOf, workOf, type StatsRun } from './stats';
import { outputStampMs, runFacts, stampOffsetHours, timingOf } from './timing';

const ltxRun = (runMs: number, cold?: boolean, frames = 121): StatsRun => ({
  at: `2026-11-12T10:00:${String(runMs % 60).padStart(2, '0')}.000Z`,
  facts: { kind: 'video', engine: 'ltx25', width: 1280, height: 704, frames, seconds: (frames - 1) / 24 },
  runMs,
  cold,
});

describe('runFacts', () => {
  it('reads an LTX run, a Studio clip on a named size, a referenced clip and an upscale of a known clip', () => {
    expect(runFacts({ kind: 'video', target: 'ltx', params: { engine: 'ltx25', width: 1280, height: 704, frames: 241, steps: 8, first: 'a.png' } })).toEqual({
      kind: 'video', engine: 'ltx25', width: 1280, height: 704, frames: 241, seconds: 10, steps: 8, first: true,
    });
    expect(runFacts({ kind: 'video', params: { quality: 'fh8', preset: 'p720', seconds: 5, image: 'a.png' } }, { presets: { p720: [1280, 720] } })).toEqual({
      kind: 'video', engine: 'fh8', preset: 'p720', width: 1280, height: 720, seconds: 5, first: true,
    });
    expect(runFacts({ kind: 'video', params: { quality: 'fh20', preset: 'custom', width: 864, height: 480, seconds: 5, references: ['a', 'b'] } })).toMatchObject({
      engine: 'ref2va', model: 'fh20', references: 2,
    });
    const clip = runFacts({ kind: 'video', params: { quality: 'fh8', width: 864, height: 480, seconds: 5 } });
    expect(runFacts({ kind: 'upscale', params: { video: 'renders/a.mp4', backend: 'recavsr', scale: 2 } }, { clip: () => clip })).toEqual({
      kind: 'upscale', engine: 'recavsr', scale: 2, input: { width: 864, height: 480, seconds: 5 },
    });
    expect(runFacts({ kind: 'llm', target: 'llm', params: { provider: 'qwen38', model: 'q', images: [] } })).toEqual({ kind: 'llm', engine: 'qwen38', model: 'q' });
  });
});

describe('timingOf', () => {
  it('derives the wait and the run, and counts what came after a measured render in the run', () => {
    expect(timingOf({ queuedAt: '2026-11-12T10:00:00.000Z', startedAt: '2026-11-12T10:00:05.000Z', finishedAt: '2026-11-12T10:01:05.000Z' })).toEqual({
      queuedAt: '2026-11-12T10:00:00.000Z', startedAt: '2026-11-12T10:00:05.000Z', finishedAt: '2026-11-12T10:01:05.000Z', waitMs: 5000, runMs: 60000,
    });
    expect(timingOf({ finishedAt: '2026-11-12T10:01:05.000Z', waitMs: 2000, workMs: 40_000, postMs: 3000, cold: true })).toMatchObject({ waitMs: 2000, runMs: 43_000, postMs: 3000, cold: true });
  });
});

describe('backfill from output names', () => {
  it('reads the stamp and the Spark offset most names agree on', () => {
    expect(outputStampMs('renders/1111-120942-365a39.mp4', 2026)).toBe(Date.UTC(2026, 10, 11, 12, 9, 42));
    expect(outputStampMs('@media/mix-e51bf4bef721.mp4', 2026)).toBeNull();
    const finished = Date.UTC(2026, 10, 11, 11, 10, 0);
    expect(stampOffsetHours([{ stampMs: finished + 3600_000 - 60_000, finishedMs: finished }, { stampMs: finished + 3600_000 - 20_000, finishedMs: finished }])).toBe(1);
  });

  it('times old generations approximately, counts each output once and leaves out failures and frames', () => {
    const old = (id: string, path: string, createdAt: string, status: Generation['status'] = 'ok'): Generation => ({
      id, createdAt, status, request: { kind: 'scout', params: { image_model: 'qwen', width: 1344, height: 768, count: 1 } }, assets: [{ type: 'image', path }],
    });
    const a = old('a', 'scouts/1111-122851-926968/scout_s1.png', '2026-11-11T11:29:12.300Z');
    const b = old('b', 'scouts/1111-123000-926969/scout_s2.png', '2026-11-11T11:30:30.000Z');
    const failed = old('c', 'scouts/1111-123100-92696a/scout_s3.png', '2026-11-11T11:31:30.000Z', 'error');
    const frame: Generation = { id: 'f', createdAt: '2026-11-11T11:40:00.000Z', status: 'ok', request: { kind: 'frame', target: 'frame', params: {} }, assets: [{ type: 'image', path: 'uploads/x.png' }] };
    const runs = runsOf([flow([node('i', 'image', { generations: [a, b, failed, frame] })]), flow([node('i', 'image', { generations: [{ ...a, id: 'copy' }] })], [], 'f2')]);
    expect(runs.map((run) => [run.runMs, run.approximate])).toEqual([[21_300, true], [30_000, true]]);
    // Queued while `a` rendered: it began when `a` ended.
    const queued = old('q', 'scouts/1111-122900-92696b/scout_s4.png', '2026-11-11T11:29:40.000Z');
    expect(runsOf([flow([node('i', 'image', { generations: [a, queued] })])]).map((run) => run.runMs)).toEqual([21_300, 27_700]);
  });
});

describe('statsOf', () => {
  it('computes median and p90, and keeps cold runs apart', () => {
    expect(quantile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(quantile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9)).toBe(91);
    const [group] = statsOf([ltxRun(132_000, true), ltxRun(100_000, false), ltxRun(110_000)]);
    expect(group).toMatchObject({ engine: 'ltx25', kind: 'video', label: '1.0 MP · 5 s', unit: 'clip second', all: { runs: 3, medianMs: 110_000 } });
    expect(group?.warm).toEqual({ runs: 2, medianMs: 105_000, p90Ms: 109_000, rateMs: 21_000 });
    expect(group?.cold).toMatchObject({ runs: 1, medianMs: 132_000 });
  });

  it('bands video by 0.2 MP and pictures by 0.5 MP, and tells edits and inputs apart', () => {
    expect(workOf({ kind: 'video', engine: 'fh8', width: 1376, height: 768, seconds: 5 }).label).toBe('1.0 MP · 5 s');
    expect(workOf({ kind: 'video', engine: 'ltx25', width: 1024, height: 576, seconds: 5, first: true }).label).toBe('0.6 MP · 5 s · first frame');
    expect(workOf({ kind: 'edit', engine: 'minimax-h3-image', width: 4096, height: 2304 }).label).toBe('9.5 MP · edit');
  });
});

describe('estimates', () => {
  it('uses the same work when measured, else the rate of the nearest size, and falls back to the reference', () => {
    const groups = statsOf([ltxRun(100_000, false), ltxRun(120_000, false)]);
    expect(estimateOf(groups, ltxRun(0).facts)).toEqual({ ms: 110_000, runs: 2, exact: true, reference: false });
    expect(estimateOf(groups, ltxRun(0, undefined, 241).facts)).toMatchObject({ ms: 220_000, exact: false });
    expect(estimateOf(groups, { kind: 'scout', engine: 'qwen', width: 1344, height: 768 })).toBeNull();
    const stats = { runs: groups, reference: referenceStats(), at: '' };
    expect(estimateFrom(stats, { kind: 'scout', engine: 'qwen', width: 1344, height: 768, count: 1 })).toMatchObject({ ms: 20_000, reference: true, exact: true });
    expect(shownGroups(stats).filter((group) => group.engine === 'ltx25' && group.label === '1.0 MP · 5 s').map((group) => group.reference)).toEqual([false]);
  });

  it('says a duration in words', () => {
    expect(durationText(40_000)).toBe('40 s');
    expect(durationText(236_000)).toBe('4 min');
    expect(durationText(4_200_000)).toBe('1 h 10 min');
  });
});
