import { describe, expect, it } from 'vitest';
import { buildCompositionRequest } from './adapters';
import { clipSpan, exportSizes, timeline, withTimeline } from './composition';
import { caps, edge, flow, node, okGeneration } from './fixtures';
import type { Edge, FlowNode } from './flow';
import { resolveInputs } from './inputs';
import { nodeOptions } from './options';
import { inputsHash } from './stale';
import { capabilitiesSchema, type StudioProbe } from './studio';

const clip = (id: string) => node(id, 'upload', { asset: { type: 'video', path: `uploads/${id}.mp4` } });
const song = node('m', 'music', { generations: [{ ...okGeneration('1111-001649-5537ee', [{ type: 'audio', path: 'music/1111-001649-5537ee.wav' }]), request: { kind: 'music', target: 'music', params: {} } }] });
const speech = node('s', 'upload', { asset: { type: 'audio', path: 'uploads/speech.wav' } });
const probe = (duration: number | null, extra: Partial<StudioProbe> = {}): StudioProbe => ({ width: 864, height: 480, duration, sound: true, ...extra });
const probes = { 'uploads/a.mp4': probe(5.2), 'uploads/b.mp4': probe(8, { width: 1728, height: 960 }) };

// A Composition node `c` with clips a and b connected in that edge order, and what else is given.
function build(params: FlowNode['params'] = {}, extra: { nodes?: FlowNode[]; edges?: Edge[]; probes?: Record<string, StudioProbe | undefined> } = {}) {
  const nodes = [clip('a'), clip('b'), song, speech, node('c', 'composition', { params }), ...(extra.nodes ?? [])];
  const edges = extra.edges ?? [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')];
  return buildCompositionRequest(nodes[4] as FlowNode, resolveInputs(flow(nodes, edges), 'c').edges, extra.probes ?? probes, caps);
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

  it('writes the timeline as params, dropping clips no longer on it and keeping the rest', () => {
    const params = { size: '1280x720', order: 'a,gone', 'in:gone': 2, 'out:a': 4 };
    expect(withTimeline(params, [{ node: 'b', in: 0.5, out: null }, { node: 'a', in: 0, out: 4 }])).toEqual({
      size: '1280x720',
      order: 'b,a',
      'in:b': 0.5,
      'out:a': 4,
    });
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

  it("lays a Music node's take under the export, at the music level where the node sets one", () => {
    const edges = [edge('a', 'c', 'clips'), edge('m', 'c', 'soundtrack')];
    const plain = build({}, { edges });
    expect(plain.ok && plain.request.params['soundtrack']).toEqual({ take: '1111-001649-5537ee' });
    const quiet = build({ music_db: -18 }, { edges });
    expect(quiet.ok && quiet.request.params['soundtrack']).toEqual({ take: '1111-001649-5537ee', music_db: -18 });
    expect(errorsOf(build({ music_db: 3 }, { edges }))).toEqual(['music_db is a number from -30 to 0']);
  });

  it('refuses no clips, a clip of unknown length, a clip without sound, and a soundtrack that is not a song', () => {
    expect(errorsOf(build({}, { edges: [] }))).toEqual(['Connect at least one video clip']);
    expect(errorsOf(build({}, { probes: { 'uploads/a.mp4': probe(null), 'uploads/b.mp4': probe(8, { sound: false }) } }))).toEqual([
      "Studio could not read the length of a's clip",
      "b's clip has no sound, and Studio's export needs clips with sound",
    ]);
    expect(errorsOf(build({}, { edges: [edge('a', 'c', 'clips'), edge('s', 'c', 'soundtrack')] }))).toEqual([
      "Only a Music node's take can be used as the soundtrack for now",
    ]);
  });

  it("offers Studio's music level as the default", () => {
    expect(nodeOptions('composition', caps).ranges['music_db']).toEqual({ min: -30, max: 0, default: null, integer: false });
    const withLevel = capabilitiesSchema.parse({ ...caps, music: { ...caps.music, music_db: -10 } });
    expect(nodeOptions('composition', withLevel).ranges['music_db']?.default).toBe(-10);
  });
});

describe('composition staleness', () => {
  it('changes with the order, a trim, the size and the music level', () => {
    const hash = (params: FlowNode['params']) =>
      inputsHash(flow([clip('a'), clip('b'), node('c', 'composition', { params })], [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')]), 'c');
    const base = hash({ order: 'a,b' });
    for (const changed of [{ order: 'b,a' }, { order: 'a,b', 'out:a': 3 }, { order: 'a,b', size: '1280x720' }, { order: 'a,b', music_db: -12 }]) {
      expect(hash(changed)).not.toBe(base);
    }
    expect(hash({ order: 'a,b' })).toBe(base);
  });
});
