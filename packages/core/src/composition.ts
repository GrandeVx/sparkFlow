import { z } from 'zod';
import type { FlowNode } from './flow';
import type { ResolvedEdge } from './inputs';
import { levelRange } from './mix';
import { paramValue, type ParamSpec } from './options';
import type { Capabilities, StudioProbe } from './studio';

type Params = FlowNode['params'];

// A clip on a Composition node's timeline: its upstream node, and its trim in seconds from the clip's start; `out`
// null plays to the clip's end.
export type ClipEdit = { node: string; in: number; out: number | null };

// The shortest a trimmed clip may be, in seconds.
export const shortestClip = 0.5;

// Kept as the node's params, by upstream node id, so a new edge from the same node keeps them: `order` the ids joined
// by commas (an id has none), `in:<id>` and `out:<id>` the trim. A node disconnected keeps them, so connecting it again
// brings its place and trim back; they go once the node is deleted (withClipsOf).
const inKey = (id: string) => `in:${id}`;
const outKey = (id: string) => `out:${id}`;
const trimOf = (key: string) => /^(in|out):/.exec(key) !== null;
// A key kept for one upstream node: a clip's trim or an audio track (trackKey), and that node's id.
const perNode = (key: string) => /^(?:in|out|track):(.*)$/.exec(key)?.[1];
const seconds = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const storedOrder = (params: Params) => [...new Set(typeof params['order'] === 'string' ? params['order'].split(',').filter(Boolean) : [])];

// The clips of the nodes `connected` (in edge order): those the node has ordered, in its order, then the others,
// newly connected, at the end. A node no longer connected is left out.
export function timeline(params: Params, connected: readonly string[]): ClipEdit[] {
  const stored = storedOrder(params);
  const order = [...stored.filter((id) => connected.includes(id)), ...connected.filter((id) => !stored.includes(id))];
  return [...new Set(order)].map((node) => ({ node, in: seconds(params[inKey(node)]) ?? 0, out: seconds(params[outKey(node)]) }));
}

// `params` with the connected clips set to `clips`, in their order with their trims. The order slots of the clips are
// filled in the new order; a clip not among them keeps its slot and its trim.
export function withTimeline(params: Params, clips: readonly ClipEdit[]): Params {
  const ids = clips.map((clip) => clip.node);
  const editing = new Set(ids);
  const stored = storedOrder(params);
  const slotted = stored.map((id, i) => (editing.has(id) ? ids[stored.slice(0, i).filter((one) => editing.has(one)).length] : id));
  const order = [...slotted, ...ids.slice(stored.filter((id) => editing.has(id)).length)];
  const rest = Object.entries(params).filter(([key]) => key !== 'order' && !(trimOf(key) && editing.has(key.replace(/^(in|out):/, ''))));
  const trims = clips.flatMap((clip) => [
    ...(clip.in > 0 ? [[inKey(clip.node), clip.in] as const] : []),
    ...(clip.out === null ? [] : [[outKey(clip.node), clip.out] as const]),
  ]);
  return Object.fromEntries([...rest, ['order', order.join(',')], ...trims]);
}

// `params` with the order, trims and audio tracks of only the nodes that `exist` in the flow: a deleted node's are dropped. Done on a
// timeline edit rather than on the deletion, so undoing a deletion still finds them.
export function withClipsOf(params: Params, exist: ReadonlySet<string>): Params {
  const kept = Object.entries(params).filter(([key]) => {
    const node = perNode(key);
    return node === undefined || exist.has(node);
  });
  return 'order' in params
    ? Object.fromEntries([...kept.filter(([key]) => key !== 'order'), ['order', storedOrder(params).filter((id) => exist.has(id)).join(',')]])
    : Object.fromEntries(kept);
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

// An audio track on a Composition node's timeline, from an upstream node's sound: laid from `start` seconds on the
// timeline, its part from `in` to `out` (null: to its end), at `db` (null: its source's default, trackLevel), faded
// in and out over `fadeIn` and `fadeOut` seconds. Kept as the node's param `track:<id>`, one JSON text, so a track
// disconnected and connected again comes back.
const level = z.number().min(levelRange.min).max(levelRange.max);
const trackSchema = z.object({
  start: z.number().min(0).catch(0),
  in: z.number().min(0).catch(0),
  out: z.number().min(0).nullable().catch(null),
  db: level.nullable().catch(null),
  mute: z.boolean().catch(false),
  fadeIn: z.number().min(0).catch(0),
  fadeOut: z.number().min(0).catch(0),
});
export type TrackEdit = z.infer<typeof trackSchema> & { node: string };
const trackKey = (id: string) => `track:${id}`;

function parsed(text: unknown): unknown {
  try {
    return typeof text === 'string' ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

// The track of upstream node `node`: as the node keeps it, or at the start, whole, at its source's level. A `song`
// (a Music node's take) keeps the level a Composition set for its one song before it took several tracks (`music_db`).
export function audioTrack(params: Params, node: string, song = false): TrackEdit {
  const kept = z.record(z.string(), z.unknown()).catch({}).parse(parsed(params[trackKey(node)]));
  const track = trackSchema.parse(kept);
  const before = song ? level.safeParse(params['music_db']).data : undefined;
  return { ...track, db: track.db ?? before ?? null, node };
}

// Studio's levels for a song laid under a clip (app/music.py MUSIC_DB, DUCK_DB), where it does not say its own.
const studioMusicDb = -10;
const studioDuckDb = 12;
export const isSong = (from: FlowNode) => from.type === 'music';
// A track's level in dB: its own, or its source's default, Studio's song level for a song and 0 dB for any other.
export function trackLevel(track: TrackEdit, song: boolean, caps: Capabilities | undefined): number {
  return track.db ?? (song ? (caps?.music?.music_db ?? studioMusicDb) : 0);
}
// How far a song is lowered under the other sounds, in dB.
export const duckDepth = (caps: Capabilities | undefined): number => caps?.music?.duck_db ?? studioDuckDb;

export function withAudioTrack(params: Params, { node, ...track }: TrackEdit): Params {
  return { ...params, [trackKey(node)]: JSON.stringify(track) };
}

// The clips' own sound: its level in dB and whether it is muted (params `clip_db`, `clip_mute`).
export function clipSound(params: Params): { db: number; mute: boolean } {
  return { db: level.catch(0).parse(params['clip_db']), mute: params['clip_mute'] === true };
}

export type Track = TrackEdit & { from: FlowNode; path: string | undefined };

// A Composition node's audio tracks, one per node connected to its audio port, in edge order.
export function compositionTracks(node: FlowNode, edges: readonly ResolvedEdge[]): Track[] {
  return edges
    .filter((edge) => edge.port === 'soundtrack')
    .map((edge) => ({
      ...audioTrack(node.params, edge.from.id, isSong(edge.from)),
      from: edge.from,
      path: edge.assets.flatMap((asset) => (asset.type === 'audio' ? [asset.path] : []))[0],
    }));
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

// What an export of `node` is made from, as far as the flow says: its clips in order with their trims, its size, the
// clips' own sound and its audio tracks (in no order: they are mixed; a level left to its default as such). A clip's length is Studio's, not the flow's,
// so a trim to exactly the clip's end still reads as a trim (the timeline stores none: clipEdits.ts trimmed()).
export function compositionKey(node: FlowNode, edges: readonly ResolvedEdge[]): unknown {
  const clips = compositionClips(node, edges).map((clip) => [clip.path ?? null, Math.max(clip.in, 0), clip.out]);
  const size = node.params['size'] === 'first' ? 'first' : paramValue(node.params, 'size', exportSizes(undefined));
  const tracks = compositionTracks(node, edges)
    .filter((track) => !track.mute)
    .map(({ path, start, in: from, out, db, fadeIn, fadeOut }) => [path ?? null, start, from, out, db, fadeIn, fadeOut])
    .toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return [clips, size, clipSound(node.params), tracks];
}
