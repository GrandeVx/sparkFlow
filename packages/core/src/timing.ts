import { z } from 'zod';
import { isoSchema } from './ids';
import { ltxFps } from './ltx';
import type { StudioRequest } from './studio';

// How long a run took. `queuedAt` is our submit, `startedAt` when the work itself began (Studio's `started`,
// ComfyUI's execution start, our LLM request), `finishedAt` when its result was ours. `runMs` is the work and what
// came after it (a Composition's mix, an engine clip's download and sound), `postMs` that part alone. `approximate`:
// worked out afterwards (a generation from before timings were recorded), not measured. `cold`: the first run after
// its engine was loaded, when that could be told.
const ms = z.number().int().min(0);
export const runTimingSchema = z.object({
  queuedAt: isoSchema.optional(),
  startedAt: isoSchema.optional(),
  finishedAt: isoSchema,
  waitMs: ms.optional(),
  runMs: ms.optional(),
  postMs: ms.optional(),
  approximate: z.literal(true).optional(),
  cold: z.boolean().optional(),
});
export type RunTiming = z.infer<typeof runTimingSchema>;

// What a run made, as far as its time depends on it. `kind`: Studio's job kind or ours (video, scout, edit, upscale,
// voice, music, export, llm, frame, trim). `engine`: what ran it (a Studio quality such as fh8, an image model, an upscale
// method, an LTX engine, a music engine, an LLM provider). `input`: an upscale's clip, when it is known.
const positive = z.number().positive();
const count = z.number().int().min(0);
const sizeShape = { width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), seconds: positive.optional() };
export const runFactsSchema = z.object({
  kind: z.string().min(1),
  engine: z.string().min(1),
  model: z.string().optional(),
  preset: z.string().optional(),
  ...sizeShape,
  frames: count.optional(),
  steps: count.optional(),
  scale: positive.optional(),
  megapixels: positive.optional(),
  count: count.optional(),
  references: count.optional(),
  first: z.literal(true).optional(),
  last: z.literal(true).optional(),
  audio: z.literal(true).optional(),
  input: z.object(sizeShape).optional(),
});
export type RunFacts = z.infer<typeof runFactsSchema>;

// Each named size Studio renders at (`/api/state` presets), and the facts of the run that made a clip, by its path.
export type FactsContext = {
  presets?: Readonly<Record<string, readonly [number, number]>> | undefined;
  clip?: ((path: string) => RunFacts | undefined) | undefined;
};

type Params = StudioRequest['params'];
const num = (params: Params, key: string) => {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
};
const text = (params: Params, key: string) => {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};
const listed = (params: Params, ...keys: string[]) =>
  keys.reduce((sum, key) => {
    const value = params[key];
    return sum + (Array.isArray(value) ? value.length : 0);
  }, 0);
const flag = (on: boolean) => (on ? (true as const) : undefined);
// Drops what is undefined, so the facts parse as written.
const defined = <T extends Record<string, unknown>>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as T;

function clipSeconds(params: Params): number | undefined {
  const clips = z.array(z.looseObject({ in: z.number(), out: z.number() })).safeParse(params['clips']).data;
  const total = clips?.reduce((sum, clip) => sum + Math.max(0, clip.out - clip.in), 0);
  return total === undefined || total <= 0 ? undefined : Math.round(total * 100) / 100;
}

// The facts of `request`, read from what was sent; a named size and an upscale's clip from `context`.
export function runFacts(request: StudioRequest, context: FactsContext = {}): RunFacts {
  const { kind, params, target } = request;
  const size = { width: num(params, 'width'), height: num(params, 'height') };
  if (target === 'ltx') {
    const frames = num(params, 'frames');
    return defined({
      kind: 'video', engine: text(params, 'engine') ?? 'ltx', ...size, frames, seconds: frames === undefined ? undefined : (frames - 1) / ltxFps,
      steps: num(params, 'steps'), first: flag(text(params, 'first') !== undefined), last: flag(text(params, 'last') !== undefined), audio: flag(text(params, 'audio') !== undefined),
    });
  }
  if (target === 'llm') return defined({ kind: 'llm', engine: text(params, 'provider') ?? 'llm', model: text(params, 'model'), references: listed(params, 'images') || undefined });
  if (target === 'frame') return { kind: 'frame', engine: 'frame' };
  if (target === 'trim') return { kind: 'trim', engine: 'trim' };
  if (target === 'voice') return defined({ kind: 'voice', engine: 'voice', references: text(params, 'ref_audio') === undefined ? undefined : 1 });
  if (target === 'music') return defined({ kind: 'music', engine: text(params, 'engine') ?? 'music', seconds: num(params, 'seconds') });
  if (kind === 'video') {
    const preset = text(params, 'preset');
    const named = preset === undefined ? undefined : context.presets?.[preset];
    const references = listed(params, 'references', 'reference_videos', 'reference_audios');
    const quality = text(params, 'quality') ?? 'video';
    // With references Studio renders with MiniMax H3 Ref2VA, whatever the quality (see clipEngine).
    return defined({
      kind, engine: references > 0 ? 'ref2va' : quality, model: references > 0 ? quality : undefined, preset, width: size.width ?? named?.[0], height: size.height ?? named?.[1],
      seconds: num(params, 'seconds'), steps: num(params, 'steps'), references: references || undefined,
      first: flag(text(params, 'image') !== undefined), last: flag(text(params, 'last_image') !== undefined), audio: flag(listed(params, 'reference_audios') > 0),
    });
  }
  if (kind === 'scout') return defined({ kind, engine: text(params, 'image_model') ?? 'image', ...size, count: num(params, 'count') ?? 1 });
  if (kind === 'edit') {
    const model = text(params, 'image_model') ?? 'image';
    return defined({ kind, engine: model === 'qwen' && params['base'] === true ? 'qwen-full' : model, ...size, count: 1, references: 1 + listed(params, 'images') });
  }
  if (kind === 'upscale') {
    const video = text(params, 'video');
    const clip = video === undefined ? undefined : context.clip?.(video);
    const input = clip === undefined ? undefined : defined({ width: clip.width, height: clip.height, seconds: clip.seconds });
    return defined({ kind, engine: text(params, 'backend') ?? 'h3', scale: num(params, 'scale'), megapixels: num(params, 'megapixels'), input: input && Object.keys(input).length > 0 ? input : undefined });
  }
  if (kind === 'export') return defined({ kind, engine: 'export', ...size, seconds: clipSeconds(params) });
  return defined({ kind, engine: kind, seconds: num(params, 'seconds') });
}

const at = (iso: string | undefined) => (iso === undefined ? undefined : Date.parse(iso));
const span = (from: number | undefined, to: number | undefined) => (from === undefined || to === undefined ? undefined : Math.max(0, Math.round(to - from)));

// A run's timing from its moments. `workMs`, when the engine measured the work itself on its own clock, is used
// for `runMs` (with `postMs` added) in place of the span from `startedAt`, and `waitMs` likewise.
export function timingOf(moments: {
  queuedAt?: string | undefined;
  startedAt?: string | undefined;
  finishedAt: string;
  waitMs?: number | undefined;
  workMs?: number | undefined;
  postMs?: number | undefined;
  cold?: boolean | undefined;
  approximate?: boolean | undefined;
}): RunTiming {
  const { queuedAt, startedAt, finishedAt, postMs, cold } = moments;
  const post = postMs === undefined ? undefined : Math.max(0, Math.round(postMs));
  const runMs = moments.workMs === undefined ? span(at(startedAt), at(finishedAt)) : Math.max(0, Math.round(moments.workMs)) + (post ?? 0);
  const waitMs = moments.waitMs === undefined ? span(at(queuedAt), at(startedAt)) : Math.max(0, Math.round(moments.waitMs));
  return defined({ queuedAt, startedAt, finishedAt, waitMs, runMs, postMs: post, cold, approximate: moments.approximate === true ? (true as const) : undefined });
}

// Studio names each job's outputs after the moment it began on the Spark's clock, in its local time:
// `renders/1111-120942-365a39.mp4` is 11 November, 12:09:42. Read as if it were UTC; null without such a name.
const stampPattern = /(?:^|\/)(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[0-9a-f]{6}(?:[/._]|$)/;
export function outputStampMs(path: string, year: number): number | null {
  const match = stampPattern.exec(path);
  if (match === null) return null;
  const [month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number];
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

const hourMs = 3_600_000;
// The Spark's offset from UTC in whole hours, as most names tell it: a run finishes after it began, and most runs
// take less than an hour. Null when no name tells.
export function stampOffsetHours(pairs: readonly { stampMs: number; finishedMs: number }[]): number | null {
  const votes = new Map<number, number>();
  for (const { stampMs, finishedMs } of pairs) {
    const hours = Math.floor((stampMs - finishedMs) / hourMs) + 1;
    votes.set(hours, (votes.get(hours) ?? 0) + 1);
  }
  return [...votes].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
