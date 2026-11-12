import { pathsOf, type Built } from './adapters/shared';
import type { FlowNode } from './flow';
import { frameTime } from './frame';
import type { ResolvedInputs } from './inputs';

// What a Trim node cuts and so gives: a clip or a sound (`params.media`), set when its input or output is connected
// (unset on a node connected to nothing yet).
export type TrimMedia = 'video' | 'audio';
// Where the cut starts (`params.from`) and ends (`params.to`): the clip's start or end, or a time in seconds. Or the
// last N seconds of the input, whatever its length when it is cut (`params.last`, which the node stores in place of
// `from` and `to`; a request carries it as `from: { last: N }, to: "end"`).
export type TrimSpan = { from: 'start' | number | { last: number }; to: 'end' | number };
export type TrimRange = { start: number; end: number };

// The shortest cut: a few frames of a clip.
export const shortestTrim = 0.1;

const seconds = (value: number) => `${frameTime(value)} s`;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function trimMedia(params: FlowNode['params']): TrimMedia | undefined {
  const media = params['media'];
  return media === 'video' || media === 'audio' ? media : undefined;
}

// The node's cut; the whole clip when it sets none.
export function trimSpan(params: FlowNode['params']): TrimSpan | Error {
  const last = params['last'];
  if (last !== undefined) return time(last) && last >= shortestTrim - 1e-6 ? { from: { last }, to: 'end' } : new Error(`last is a length from ${shortestTrim} s`);
  const from = params['from'] ?? 'start';
  const to = params['to'] ?? 'end';
  if (from !== 'start' && !time(from)) return new Error('from is "start" or a time from 0 s');
  if (to !== 'end' && !time(to)) return new Error('to is "end" or a time from 0 s');
  if (typeof from === 'number' && typeof to === 'number' && to - from < shortestTrim - 1e-6) {
    return new Error(`The cut from ${seconds(from)} to ${seconds(to)} is shorter than ${shortestTrim} s`);
  }
  return { from, to };
}

// The cut within a clip `length` seconds long: a time past its end is taken as its end.
export function trimRange(span: TrimSpan, length: number): TrimRange | Error {
  const { from } = span;
  const start = from === 'start' ? 0 : typeof from === 'number' ? Math.min(from, length) : Math.max(0, length - from.last);
  const end = span.to === 'end' ? length : Math.min(span.to, length);
  return end - start >= shortestTrim - 1e-6
    ? { start, end }
    : new Error(`The input is ${seconds(length)} long; a cut from ${seconds(start)} to ${seconds(end)} is shorter than ${shortestTrim} s`);
}

// The span for a cut from `start` to `end` seconds of an input `duration` long (when known), to a hundredth of a second:
// its start is "start", its last hundredth "end" (so the cut follows the input to its end if it changes length).
export function trimSpanOf(start: number, end: number, duration: number | undefined): TrimSpan {
  return {
    from: start <= 0 ? 'start' : frameTime(start),
    to: duration !== undefined && end >= duration - 0.005 ? 'end' : frameTime(end),
  };
}

// The node's `params` with the cut `span` in place of the one it had (`from` and `to`, or `last`).
export function withTrimSpan(params: FlowNode['params'], span: TrimSpan): FlowNode['params'] {
  const kept = Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'from' && key !== 'to' && key !== 'last'));
  return typeof span.from === 'object' ? { ...kept, last: span.from.last } : { ...kept, from: span.from, to: span.to };
}

// A part of the connected clip or sound, cut by our own ffmpeg (the server's runner/trim.ts). Not a Studio job.
export function buildTrimRequest(node: FlowNode, inputs: ResolvedInputs): Built {
  const [video] = pathsOf(inputs, 'video');
  const [audio] = pathsOf(inputs, 'audio');
  const span = trimSpan(node.params);
  const path = video ?? audio;
  const errors = [
    ...(path === undefined ? ['Connect a video or a sound to trim'] : []),
    ...(video !== undefined && audio !== undefined ? ['Trim takes a video or a sound, not both'] : []),
    ...(span instanceof Error ? [span.message] : []),
  ];
  if (path === undefined || errors.length > 0 || span instanceof Error) return { ok: false, errors };
  return { ok: true, request: { kind: 'trim', target: 'trim', params: { media: video === undefined ? 'audio' : 'video', path, from: span.from, to: span.to } } };
}

// ffmpeg's arguments for the part `range` of `file`, written to `output` (an .mp4 for a clip, a .wav for a sound).
// Both are encoded again, so the cut lands on the times asked rather than on the clip's keyframes: H.264 at the clip's
// own size and frame rate with AAC sound, or 16-bit PCM at the sound's own sample rate.
export function trimArgs(file: string, media: TrimMedia, range: TrimRange, output: string): string[] {
  const length = Math.round((range.end - range.start) * 1000) / 1000;
  const encode =
    media === 'video'
      ? ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
      : ['-map', '0:a:0', '-c:a', 'pcm_s16le'];
  return [
    'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
    ...(range.start > 0 ? ['-ss', String(Math.round(range.start * 1000) / 1000)] : []), '-t', String(length),
    '-protocol_whitelist', 'file', '-i', file,
    ...encode,
    output,
  ];
}
