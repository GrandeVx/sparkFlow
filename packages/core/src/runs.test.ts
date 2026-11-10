import { describe, expect, it } from 'vitest';
import { chainOrder } from './chain';
import { edge, flow, node, okGeneration, pictureNode } from './fixtures';
import type { Edge } from './flow';
import { mentionToken, runInputs } from './mentions';
import { inputsHash, isStale } from './stale';

const media = (id: string, type: 'image' | 'video' | 'audio') => node(id, 'upload', { asset: { type, path: `uploads/${id}` } });
const text = (id: string, prompt: string) => node(id, 'text', { prompt });
const promptOf = (f: ReturnType<typeof flow>, id: string) => runInputs(f, id).node?.prompt;

describe('mentions', () => {
  it('writes a mentioned text in place and does not also put it first; unmentioned text still goes first', () => {
    const f = flow(
      [text('a', 'a red fox'), text('b', 'Cinematic.'), node('i', 'image', { prompt: `Draw ${mentionToken('a-i-prompt')} in snow` })],
      [edge('a', 'i', 'prompt'), edge('b', 'i', 'prompt')],
    );
    const { node: ready, inputs, problems } = runInputs(f, 'i');
    expect(ready?.prompt).toBe('Draw a red fox in snow');
    expect(inputs['prompt']).toEqual([{ type: 'text', text: 'Cinematic.' }]);
    expect(problems).toEqual([]);
  });

  it("names a video's references as Studio numbers them, a video's own sound first when it is a reference", () => {
    const nodes = [media('p1', 'image'), media('p2', 'image'), media('v1', 'video'), media('v2', 'video'), media('s1', 'audio')];
    const edges = [edge('p1', 'v', 'refs'), edge('p2', 'v', 'refs'), edge('v1', 'v', 'refVideos'), edge('v2', 'v', 'refVideos'), edge('s1', 'v', 'refAudios')];
    const prompt = ['p2-v-refs', 'v2-v-refVideos', 's1-v-refAudios'].map(mentionToken).join(' / ');
    expect(promptOf(flow([...nodes, node('v', 'video', { prompt })], edges), 'v')).toBe('<Picture 2> / <Video 2> / <Audio 1>');
    const sounded = node('v', 'video', { prompt, params: { reference_video_sound: true } });
    expect(promptOf(flow([...nodes, sounded], edges), 'v')).toBe('<Picture 2> / <Video 2> / <Audio 3>');
  });

  it("names an edit's pictures as its model does, and other media by their node's name", () => {
    const edit = flow(
      [pictureNode('a'), pictureNode('b'), node('i', 'image', { prompt: `Put ${mentionToken('b-i-images')} beside ${mentionToken('a-i-images')}` })],
      [edge('a', 'i', 'images'), edge('b', 'i', 'images')],
    );
    expect(promptOf(edit, 'i')).toBe('Put image 2 beside image 1');
    const framed = flow([pictureNode('Hero'), node('v', 'video', { prompt: `Start on ${mentionToken('Hero-v-first')}` })], [edge('Hero', 'v', 'first')]);
    expect(promptOf(framed, 'v')).toBe('Start on Hero');
  });

  it('reports a mention of a connection that is gone and keeps the token', () => {
    const f = flow([node('i', 'image', { name: 'Poster', prompt: `a ${mentionToken('gone')}` })]);
    expect(runInputs(f, 'i')).toMatchObject({
      node: { prompt: 'a {{edge:gone}}' },
      problems: [{ port: 'prompt', node: 'i', reason: "Poster's prompt mentions a connection that no longer exists" }],
    });
  });
});

describe('chainOrder', () => {
  it('runs a diamond once per node, each after its upstream, and leaves out what is not downstream', () => {
    const edges: Edge[] = [edge('a', 'b', 'images'), edge('a', 'c', 'first'), edge('b', 'd', 'first'), edge('c', 'd', 'refVideos'), edge('x', 'd', 'last')];
    const nodes = [node('d', 'video'), node('c', 'video'), node('b', 'image'), node('a', 'image'), node('x', 'image')];
    // Ties go in the flow's node order: c is listed before b.
    expect(chainOrder(flow(nodes, edges), 'a')).toEqual(['a', 'c', 'b', 'd']);
    expect(chainOrder(flow(nodes, edges), 'b')).toEqual(['b', 'd']);
    expect(chainOrder(flow(nodes, edges), 'nope')).toEqual([]);
  });
});

describe('isStale', () => {
  const made = (hash: string) => ({ ...okGeneration('g1', [{ type: 'image' as const, path: 'scouts/v.png' }]), inputsHash: hash });

  it('is false until the inputs or params change, then true', () => {
    const base = flow([text('t', 'a fox'), node('i', 'image', { prompt: 'x' })], [edge('t', 'i', 'prompt')]);
    const fresh = flow(base.nodes.map((one) => (one.id === 'i' ? { ...one, generations: [made(inputsHash(base, 'i'))] } : one)), base.edges);
    expect(isStale(fresh, 'i')).toBe(false);
    const prompted = { ...fresh, nodes: fresh.nodes.map((one) => (one.id === 'i' ? { ...one, prompt: 'y' } : one)) };
    expect(isStale(prompted, 'i')).toBe(true);
    const upstream = { ...fresh, nodes: fresh.nodes.map((one) => (one.id === 't' ? { ...one, prompt: 'a wolf' } : one)) };
    expect(isStale(upstream, 'i')).toBe(true);
    const params = { ...fresh, nodes: fresh.nodes.map((one) => (one.id === 'i' ? { ...one, params: { seed: 3 } } : one)) };
    expect(isStale(params, 'i')).toBe(true);
  });

  it("follows the upstream node's selected generation, and is false without a hash", () => {
    const up = node('p', 'image', {
      generations: [okGeneration('one', [{ type: 'image', path: 'a.png' }]), okGeneration('two', [{ type: 'image', path: 'b.png' }])],
    });
    const base = flow([up, node('v', 'video', { prompt: 'go' })], [edge('p', 'v', 'first')]);
    const fresh = flow(base.nodes.map((one) => (one.id === 'v' ? { ...one, generations: [made(inputsHash(base, 'v'))] } : one)), base.edges);
    expect(isStale(fresh, 'v')).toBe(false);
    const picked = { ...fresh, nodes: fresh.nodes.map((one) => (one.id === 'p' ? { ...one, selected: 'one' } : one)) };
    expect(isStale(picked, 'v')).toBe(true);
    const old = flow([node('v', 'video', { generations: [okGeneration('g', [])] })]);
    expect(isStale(old, 'v')).toBe(false);
  });
});
