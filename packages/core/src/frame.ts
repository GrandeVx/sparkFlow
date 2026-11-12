import { pathsOf, type Built } from './adapters/shared';
import type { FlowNode } from './flow';
import type { ResolvedInputs } from './inputs';

// Where in its clip a Frame node takes its still (`params.at`): the first frame, the last, or a time in seconds.
export type FrameAt = 'first' | 'last' | number;

// A time as the node stores it: to a hundredth of a second.
export const frameTime = (seconds: number) => Math.round(Math.max(0, seconds) * 100) / 100;

// The `at` for a player stopped at `seconds` of a clip `duration` long (when known): its start is the first frame, the
// last hundredth of a second the last (a time rounded up past the end would be refused).
export function frameAtTime(seconds: number, duration: number | undefined): FrameAt {
  if (seconds <= 0) return 'first';
  return duration !== undefined && seconds >= duration - 0.01 ? 'last' : frameTime(seconds);
}

// The node's `at`; the first frame when it sets none.
export function frameAt(params: FlowNode['params']): FrameAt | Error {
  const at = params['at'] ?? 'first';
  if (at === 'first' || at === 'last') return at;
  return typeof at === 'number' && Number.isFinite(at) && at >= 0 ? at : new Error('at is "first", "last" or a time from 0 s');
}

// A still from the connected clip (Studio's `POST /api/frame`, or our own ffmpeg for our own files, see the server's
// runner/frame.ts). Not a Studio job: Studio answers at once.
export function buildFrameRequest(node: FlowNode, inputs: ResolvedInputs): Built {
  const [video] = pathsOf(inputs, 'video');
  const at = frameAt(node.params);
  const errors = [...(video === undefined ? ['Connect a video to take a frame from'] : []), ...(at instanceof Error ? [at.message] : [])];
  if (video === undefined || at instanceof Error) return { ok: false, errors };
  return { ok: true, request: { kind: 'frame', target: 'frame', params: { video, at } } };
}

// ffmpeg's arguments for a still of `file` at `at`, written as a PNG to `output`. The last frame is the last one that
// decodes: ffmpeg reads the last second and keeps writing over `output`, so the last frame written stays.
export function frameArgs(file: string, at: FrameAt, output: string): string[] {
  const seek = at === 'last' ? ['-sseof', '-1'] : at === 'first' ? [] : ['-ss', String(at)];
  return [
    'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
    ...seek, '-protocol_whitelist', 'file', '-i', file,
    '-map', '0:v:0', ...(at === 'last' ? [] : ['-frames:v', '1']), '-update', '1',
    output,
  ];
}
