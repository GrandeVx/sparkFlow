import type { FlowNode } from './flow';
import { selectedGeneration, type ResolvedEdge } from './inputs';
import type { ParamSpec } from './options';
import type { StudioProbe } from './studio';

type Params = FlowNode['params'];

// A clip on a Composition node's timeline: its upstream node, and its trim in seconds from the clip's start; `out`
// null plays to the clip's end.
export type ClipEdit = { node: string; in: number; out: number | null };

// The shortest a trimmed clip may be, in seconds.
export const shortestClip = 0.5;

// Kept as the node's params, by upstream node id, so a new edge from the same node keeps them: `order` the ids joined
// by commas (an id has none), `in:<id>` and `out:<id>` the trim.
const inKey = (id: string) => `in:${id}`;
const outKey = (id: string) => `out:${id}`;
const seconds = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

// The clips of the nodes `connected` (in edge order): those the node has ordered, in its order, then the others,
// newly connected, at the end. A node no longer connected is left out.
export function timeline(params: Params, connected: readonly string[]): ClipEdit[] {
  const stored = typeof params['order'] === 'string' ? params['order'].split(',') : [];
  const order = [...stored.filter((id) => connected.includes(id)), ...connected.filter((id) => !stored.includes(id))];
  return [...new Set(order)].map((node) => ({ node, in: seconds(params[inKey(node)]) ?? 0, out: seconds(params[outKey(node)]) }));
}

// `params` with the timeline set to `clips`; the order and trims of any other clip are dropped.
export function withTimeline(params: Params, clips: readonly ClipEdit[]): Params {
  const rest = Object.entries(params).filter(([key]) => key !== 'order' && !key.startsWith('in:') && !key.startsWith('out:'));
  const trims = clips.flatMap((clip) => [
    ...(clip.in > 0 ? [[inKey(clip.node), clip.in] as const] : []),
    ...(clip.out === null ? [] : [[outKey(clip.node), clip.out] as const]),
  ]);
  return Object.fromEntries([...rest, ['order', clips.map((clip) => clip.node).join(',')], ...trims]);
}

// The part of a clip `duration` seconds long that plays: inside the clip, and at least shortestClip long (the whole
// clip when it is shorter).
export function clipSpan(clip: ClipEdit, duration: number): { in: number; out: number } {
  const least = Math.min(shortestClip, duration);
  const start = Math.min(Math.max(clip.in, 0), duration - least);
  return { in: start, out: Math.min(Math.max(clip.out ?? duration, start + least), duration) };
}

export type Clip = ClipEdit & { from: FlowNode; path: string | undefined };

// A Composition node's clips in its timeline's order, with what each upstream node gives.
export function compositionClips(node: FlowNode, edges: readonly ResolvedEdge[]): Clip[] {
  const clips = edges.filter((edge) => edge.port === 'clips');
  return timeline(node.params, clips.map((edge) => edge.from.id)).flatMap((edit) => {
    const edge = clips.find((one) => one.from.id === edit.node);
    const path = edge?.assets.flatMap((asset) => (asset.type === 'video' ? [asset.path] : []))[0];
    return edge === undefined ? [] : [{ ...edit, from: edge.from, path }];
  });
}

// Studio lays only a song of its own under an export: the take is looked up by id (app/music.py one_take()). A Music
// node's take is the generation its job left, whose id is the job's, which is the take's.
export const soundtrackOnly = "Only a Music node's take can be used as the soundtrack for now";
export function soundtrackTake(from: FlowNode): string | undefined {
  return from.type === 'music' ? selectedGeneration(from)?.id : undefined;
}

// Hard-coded: Studio serves no list of export sizes. 1920 × 1080 is its default; it scales each clip to fit and pads.
// "first": the first clip's own size, offered when it is known.
const fixedSizes = [
  { value: '1920x1080', label: '1920×1080', note: "Landscape, Studio's default" },
  { value: '1280x720', label: '1280×720', note: 'Landscape' },
  { value: '1080x1920', label: '1080×1920', note: 'Vertical' },
];
export function exportSizes(first: StudioProbe | undefined): ParamSpec {
  const own = first?.width && first.height ? [{ value: 'first', label: 'Same as first clip', note: `${first.width} × ${first.height}` }] : [];
  return { options: [...fixedSizes, ...own], default: '1920x1080' };
}

// The width and height of `size` (a value of exportSizes), even as the H.264 encoder needs.
export function exportSize(size: ParamSpec['default'], first: StudioProbe | undefined): [number, number] {
  const even = (n: number) => n - (n % 2);
  if (size === 'first' && first?.width && first.height) return [even(first.width), even(first.height)];
  const [width = 1920, height = 1080] = String(size).split('x').map(Number);
  return [width, height];
}
