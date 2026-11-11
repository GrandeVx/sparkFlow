import { describe, expect, it } from 'vitest';
import { buildCompositionRequest } from './adapters';
import { audioTrack, clipSpan, exportSizes, timeline, withAudioTrack, withClipsOf, withTimeline } from './composition';
import { caps, edge, flow, node, okGeneration } from './fixtures';
import type { Edge, FlowNode } from './flow';
import { resolveInputs } from './inputs';
import { inputsHash } from './stale';
import { capabilitiesSchema, type StudioProbe } from './studio';

const clip = (id: string) => node(id, 'upload', { asset: { type: 'video', path: `uploads/${id}.mp4` } });
const song = node('m', 'music', { generations: [{ ...okGeneration('1111-001649-5537ee', [{ type: 'audio', path: 'music/1111-001649-5537ee.wav' }]), request: { kind: 'music', target: 'music', params: {} } }] });
const speech = node('s', 'upload', { asset: { type: 'audio', path: 'uploads/speech.wav' } });
const probe = (duration: number | null, extra: Partial<StudioProbe> = {}): StudioProbe => ({ width: 864, height: 480, duration, sound: true, ...extra });
const sound = (duration: number): StudioProbe => ({ width: null, height: null, duration, sound: true });
const probes = { 'uploads/a.mp4': probe(5.2), 'uploads/b.mp4': probe(8, { width: 1728, height: 960 }), 'music/1111-001649-5537ee.wav': sound(30), 'uploads/speech.wav': sound(4) };

// A Composition node `c` with clips a and b connected in that edge order, and what else is given.
function build(params: FlowNode['params'] = {}, extra: { nodes?: FlowNode[]; edges?: Edge[]; probes?: Record<string, StudioProbe | Error | undefined>; caps?: typeof caps } = {}) {
  const nodes = [clip('a'), clip('b'), song, speech, node('c', 'composition', { params }), ...(extra.nodes ?? [])];
  const edges = extra.edges ?? [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')];
  return buildCompositionRequest(nodes[4] as FlowNode, resolveInputs(flow(nodes, edges), 'c').edges, extra.probes ?? probes, extra.caps ?? caps);
}
const errorsOf = (built: ReturnType<typeof build>) => (built.ok ? [] : built.errors);

describe('composition timeline', () => {
  it('keeps the stored order of connected clips, appends new ones and drops disconnected ones', () => {
    const params = { order: 'b,gone,a', 'in:b': 1, 'out:b': 3, 'in:gone': 2 };
    expect(timeline(params, ['a', 'b', 'new'])).toEqual([
      { node: 'b', in: 1, out: 3 },
      { node: 'a', in: 0, out: null },
      { node: 'new', in: 0, out: null },
    ]);
    expect(timeline({}, ['a', 'b']).map((one) => one.node)).toEqual(['a', 'b']);
  });

  it('writes the timeline as params, keeping the place and trim of a clip not connected now', () => {
    const params = { size: '1280x720', order: 'a,gone,b', 'in:gone': 2, 'out:a': 4 };
    expect(withTimeline(params, [{ node: 'b', in: 0.5, out: null }, { node: 'a', in: 0, out: 4 }, { node: 'new', in: 0, out: 2 }])).toEqual({
      size: '1280x720',
      order: 'b,gone,a,new',
      'in:gone': 2,
      'in:b': 0.5,
      'out:a': 4,
      'out:new': 2,
    });
  });

  it('brings back the trim of a clip disconnected and connected again, and forgets a deleted node', () => {
    const trimmed = withTimeline({}, [{ node: 'a', in: 1, out: 3 }, { node: 'b', in: 0, out: null }]);
    // b is moved while a is disconnected.
    const edited = withTimeline(trimmed, timeline(trimmed, ['b']).map((clip) => ({ ...clip, out: 2 })));
    expect(timeline(edited, ['b', 'a'])).toEqual([
      { node: 'a', in: 1, out: 3 },
      { node: 'b', in: 0, out: 2 },
    ]);
    // a's node deleted from the flow.
    expect(withClipsOf({ ...edited, size: 'first' }, new Set(['b', 'c']))).toEqual({ order: 'b', 'out:b': 2, size: 'first' });
    expect(withClipsOf({ size: 'first' }, new Set(['b']))).toEqual({ size: 'first' });
  });

  it('keeps a trim inside the clip and at least half a second long', () => {
    expect(clipSpan({ node: 'a', in: 1, out: null }, 5)).toEqual({ in: 1, out: 5 });
    expect(clipSpan({ node: 'a', in: 4.9, out: 9 }, 5)).toEqual({ in: 4.5, out: 5 });
    expect(clipSpan({ node: 'a', in: 2, out: 2.1 }, 5)).toEqual({ in: 2, out: 2.5 });
    expect(clipSpan({ node: 'a', in: 0, out: null }, 0.3)).toEqual({ in: 0, out: 0.3 });
  });
});

describe('composition adapter', () => {
  it('exports the clips in the chosen order with their trims, at 1920 x 1080 by default', () => {
    expect(build({ order: 'b,a', 'in:b': 1, 'out:b': 3 })).toEqual({
      ok: true,
      request: {
        kind: 'export',
        params: {
          clips: [
            { path: 'uploads/b.mp4', in: 1, out: 3, duration: 8 },
            { path: 'uploads/a.mp4', in: 0, out: 5.2, duration: 5.2 },
          ],
          width: 1920,
          height: 1080,
        },
      },
    });
  });

  it("offers the first clip's size when it is known, and uses it", () => {
    expect(exportSizes(probe(5)).options.map((one) => one.value)).toEqual(['1920x1080', '1280x720', '1080x1920', 'first']);
    expect(exportSizes(probe(5, { width: null })).options.map((one) => one.value)).not.toContain('first');
    const built = build({ order: 'b,a', size: 'first' });
    expect(built.ok && [built.request.params['width'], built.request.params['height']]).toEqual([1728, 960]);
    const vertical = build({ size: '1080x1920' });
    expect(vertical.ok && [vertical.request.params['width'], vertical.request.params['height']]).toEqual([1080, 1920]);
  });

  it('mixes every audio track, placed, trimmed and at its level, with the clips\' sound, and leaves muted ones out', () => {
    const edges = [edge('a', 'c', 'clips'), edge('m', 'c', 'soundtrack'), edge('s', 'c', 'soundtrack')];
    const params = withAudioTrack(withAudioTrack({ clip_db: -6 }, { ...audioTrack({}, 's'), start: 2, in: 0.5, db: -3, fadeOut: 1 }), { ...audioTrack({}, 'm'), out: 12, db: -12 });
    const built = build(params, { edges });
    expect(built.ok && built.request.mix).toEqual({
      clips: { db: -6, mute: false },
      tracks: [
        { path: 'music/1111-001649-5537ee.wav', start: 0, in: 0, out: 12, db: -12, fadeIn: 0, fadeOut: 0, duck: true },
        { path: 'uploads/speech.wav', start: 2, in: 0.5, out: 4, db: -3, fadeIn: 0, fadeOut: 1, duck: false },
      ],
      duckDb: 12,
    });
    const muted = build(withAudioTrack({ clip_mute: true }, { ...audioTrack({}, 'm'), mute: true }), { edges: edges.slice(0, 2) });
    expect(muted.ok && muted.request.mix).toEqual({ clips: { db: 0, mute: true }, tracks: [], duckDb: 12 });
    // No track and the clips' sound as it is: Studio's export alone, as before.
    const plain = build({}, { edges: [edge('a', 'c', 'clips')] });
    expect(plain.ok && 'mix' in plain.request).toBe(false);
    expect(errorsOf(build({}, { edges, probes: { ...probes, 'uploads/speech.wav': new Error('not media') } }))).toEqual(["Studio could not read s's sound: not media"]);
  });

  it("lays a song at Studio's song level unless the track says otherwise, and keeps the level set for the one song before", () => {
    const edges = [edge('a', 'c', 'clips'), edge('m', 'c', 'soundtrack'), edge('s', 'c', 'soundtrack')];
    const levels = (built: ReturnType<typeof build>) => (built.ok ? built.request.mix?.tracks.map((track) => track.db) : []);
    // Studio's own when it says them, its defaults (-10 dB, ducked by 12) when it does not.
    expect(levels(build({}, { edges }))).toEqual([-10, 0]);
    const said = capabilitiesSchema.parse({ ...caps, music: { ...caps.music, music_db: -8, duck_db: 6 } });
    const withSaid = build({}, { edges, caps: said });
    expect(levels(withSaid)).toEqual([-8, 0]);
    expect(withSaid.ok && withSaid.request.mix?.duckDb).toBe(6);
    expect(levels(build({ music_db: -18 }, { edges }))).toEqual([-18, 0]);
    expect(levels(build(withAudioTrack({ music_db: -18 }, { ...audioTrack({}, 'm', true), db: -4 }), { edges }))).toEqual([-4, 0]);
    expect(audioTrack({ music_db: -18 }, 's')).toMatchObject({ db: null });
  });

  it('reads a stored track leniently: a broken one is the default track', () => {
    expect(audioTrack({ 'track:s': 'not json' }, 's')).toEqual({ node: 's', start: 0, in: 0, out: null, db: null, mute: false, fadeIn: 0, fadeOut: 0 });
    expect(audioTrack({ 'track:s': '{"start":3,"db":40}' }, 's')).toMatchObject({ start: 3, db: null });
    expect(withClipsOf({ 'track:s': '{}', 'track:gone': '{}' }, new Set(['s']))).toEqual({ 'track:s': '{}' });
  });

  it('refuses no clips, a clip of unknown length and a clip without sound', () => {
    expect(errorsOf(build({}, { edges: [] }))).toEqual(['Connect at least one video clip']);
    expect(errorsOf(build({}, { probes: { 'uploads/a.mp4': probe(null), 'uploads/b.mp4': probe(8, { sound: false }) } }))).toEqual([
      "Studio could not read the length of a's clip",
      "b's clip has no sound, and Studio's export needs clips with sound",
    ]);
  });

  it("says Studio's reason when a clip could not be read, and refuses a clip of unknown sound or under one frame", () => {
    const probes = { 'uploads/a.mp4': new Error('the file is not readable media'), 'uploads/b.mp4': probe(8, { sound: null }) };
    expect(errorsOf(build({}, { probes }))).toEqual([
      "Studio could not read a's clip: the file is not readable media",
      "b's clip has no sound, and Studio's export needs clips with sound",
    ]);
    expect(errorsOf(build({}, { probes: { 'uploads/a.mp4': probe(0.02), 'uploads/b.mp4': probe(8) } }))).toEqual([
      "a's clip is shorter than one frame",
    ]);
  });
});

describe('composition staleness', () => {
  const clips = [clip('a'), clip('b')];
  const hash = (params: FlowNode['params'], edges = [edge('a', 'c', 'clips'), edge('b', 'c', 'clips'), edge('m', 'c', 'soundtrack')], nodes = [...clips, song]) =>
    inputsHash(flow([...nodes, node('c', 'composition', { params })], edges), 'c');
  const base = withAudioTrack({ order: 'a,b', 'out:a': 3 }, { ...audioTrack({}, 'm'), db: -12 });

  it('does not change when the export would be the same', () => {
    // The edges made again in the other order, with the order stored.
    expect(hash(base, [edge('b', 'c', 'clips'), edge('m', 'c', 'soundtrack'), edge('a', 'c', 'clips')])).toBe(hash(base));
    // A disconnected clip's leftover trim, and its place in the order.
    expect(hash({ ...base, order: 'a,gone,b', 'in:gone': 2 })).toBe(hash(base));
    // The default size written out, and the track of a node no longer connected.
    expect(hash({ ...base, size: '1920x1080' })).toBe(hash(base));
    const silent = [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')];
    expect(hash(withAudioTrack(base, { ...audioTrack({}, 'm'), db: -3 }), silent)).toBe(hash(base, silent));
  });

  it("changes with a trim, the order, the size, a track's place or level, the clips' sound and a new upstream take", () => {
    const track = audioTrack(base, 'm');
    const changed = [
      { ...base, 'out:a': 2 },
      { ...base, order: 'b,a' },
      { ...base, size: '1280x720' },
      withAudioTrack(base, { ...track, db: -20 }),
      withAudioTrack(base, { ...track, start: 1 }),
      withAudioTrack(base, { ...track, mute: true }),
      { ...base, clip_mute: true },
    ].map((params) => hash(params));
    expect(new Set([hash(base), ...changed]).size).toBe(8);
    const newTake = node('m', 'music', { generations: [...song.generations, { ...okGeneration('1111-002000-aaaaaa', [{ type: 'audio', path: 'music/1111-002000-aaaaaa.wav' }]), request: { kind: 'music', target: 'music', params: {} } }] });
    expect(hash(base, undefined, [...clips, newTake])).not.toBe(hash(base));
    const newClip = [clip('a'), node('b', 'upload', { asset: { type: 'video', path: 'uploads/b2.mp4' } })];
    expect(hash(base, undefined, [...newClip, song])).not.toBe(hash(base));
  });
});
