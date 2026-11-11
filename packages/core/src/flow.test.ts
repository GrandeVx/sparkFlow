import { describe, expect, it } from 'vitest';
import { assetFromPath, assetsFromOutputs } from './assets';
import { canConnect } from './connections';
import { caps, edge, flow, node, okGeneration, pictureNode } from './fixtures';
import { flowSchema } from './flow';
import { resolveInputs } from './inputs';
import { nodeOptions } from './options';
import { capabilitiesSchema } from './studio';

describe('flow schema', () => {
  it('accepts a flow and refuses unsafe ids, escaping paths and dangling edges', () => {
    expect(flowSchema.safeParse(flow([node('a', 'text')])).success).toBe(true);
    expect(flowSchema.safeParse(flow([], [], '../etc')).success).toBe(false);
    const escaping = node('u', 'upload', { asset: { type: 'image', path: '../secret.png' } });
    expect(flowSchema.safeParse(flow([escaping])).success).toBe(false);
    expect(flowSchema.safeParse(flow([node('a', 'text')], [edge('a', 'x', 'prompt')])).success).toBe(false);
  });
});

describe('flow schema edges', () => {
  const nodes = [node('t', 'text'), pictureNode('a'), pictureNode('b'), node('v', 'video')];
  const errors = (edges: ReturnType<typeof edge>[], all = nodes) => {
    const parsed = flowSchema.safeParse(flow(all, edges));
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
  };

  it('accepts edges into ports the target has, several into a multi port', () => {
    expect(errors([edge('t', 'v', 'prompt'), edge('a', 'v', 'refs'), edge('b', 'v', 'refs')])).toEqual([]);
  });

  it('rejects an unknown port, a self-edge, a repeated edge, a second edge into a single port, repeated node ids', () => {
    expect(errors([edge('a', 'v', 'images')])).toEqual(['edge a-v-images goes into v/images, which a video node does not have']);
    expect(errors([edge('a', 'a', 'images')])).toEqual(['edge a-a-images goes from a node into itself']);
    expect(errors([edge('a', 'v', 'refs'), { ...edge('a', 'v', 'refs'), id: 'again' }])).toEqual(['edge again repeats another edge']);
    expect(errors([edge('a', 'v', 'first'), edge('b', 'v', 'first')])).toEqual(['v/first takes one edge']);
    expect(errors([], [...nodes, node('t', 'text')])).toEqual(['node ids repeat']);
  });
});

describe('assets', () => {
  it('types Studio paths by suffix and drops the scout contact sheet', () => {
    expect(assetFromPath('uploads/a.MOV')).toEqual({ type: 'video', path: 'uploads/a.MOV' });
    expect(assetFromPath('uploads/a.txt')).toBeNull();
    expect(assetsFromOutputs(['scouts/j/scout_s7.png', 'scouts/j/sheet.jpg'])).toEqual([
      { type: 'image', path: 'scouts/j/scout_s7.png' },
    ]);
  });
});

describe('canConnect', () => {
  const nodes = [node('t', 'text'), pictureNode('i'), node('v', 'video'), node('u', 'upload')];

  it('accepts matching types and refuses mismatches, unknown ports, self-edges and untyped uploads', () => {
    const f = flow(nodes);
    expect(canConnect(f, edge('t', 'v', 'prompt'), caps).ok).toBe(true);
    expect(canConnect(f, edge('i', 'v', 'first'), caps).ok).toBe(true);
    expect(canConnect(f, edge('t', 'v', 'first'), caps)).toMatchObject({ ok: false });
    expect(canConnect(f, edge('i', 'v', 'nope'), caps)).toMatchObject({ ok: false });
    expect(canConnect(f, edge('i', 'i', 'images'), caps)).toMatchObject({ ok: false, reason: 'A node cannot feed itself' });
    expect(canConnect(f, edge('u', 'v', 'first'), caps)).toMatchObject({ ok: false });
  });

  it('checks types without capabilities, leaving out the limits that need them', () => {
    const sources = Array.from({ length: 10 }, (_, i) => pictureNode(`p${i}`));
    const full = flow([...nodes, ...sources], sources.slice(0, 9).map((one) => edge(one.id, 'v', 'refs')));
    expect(canConnect(full, edge('p9', 'v', 'refs')).ok).toBe(true);
    expect(canConnect(full, edge('t', 'v', 'first'))).toMatchObject({ ok: false });
  });

  it('takes one edge on a single port and up to max on a multi port', () => {
    const single = flow(nodes, [edge('i', 'v', 'first')]);
    expect(canConnect(single, edge('i', 'v', 'last'), caps).ok).toBe(true);
    const other = pictureNode('j');
    expect(canConnect({ ...single, nodes: [...nodes, other] }, edge('j', 'v', 'first'), caps)).toMatchObject({
      ok: false,
    });
    const sources = Array.from({ length: 10 }, (_, i) => pictureNode(`p${i}`));
    const full = flow(
      [...nodes, ...sources],
      sources.slice(0, 9).map((one) => edge(one.id, 'v', 'refs')),
    );
    expect(canConnect(full, edge('p9', 'v', 'refs'), caps)).toMatchObject({ ok: false, reason: 'refs takes at most 9' });
    expect(canConnect(full, edge('p0', 'v', 'refs'), caps)).toMatchObject({ ok: false, reason: 'Already connected' });
  });

  it('refuses a loop', () => {
    const a = pictureNode('a');
    const b = pictureNode('b');
    const c = pictureNode('c');
    const chain = flow([a, b, c], [edge('a', 'b', 'images'), edge('b', 'c', 'images')]);
    expect(canConnect(chain, edge('c', 'a', 'images'), caps)).toMatchObject({ ok: false, reason: 'That would make a loop' });
  });
});

describe('resolveInputs', () => {
  it('gives text, the selected generation and uploads, in edge order', () => {
    const picked = node('i', 'image', {
      selected: 'old',
      generations: [
        okGeneration('old', [{ type: 'image', path: 'scouts/old.png' }]),
        okGeneration('new', [{ type: 'image', path: 'scouts/new.png' }]),
      ],
    });
    const upload = node('u', 'upload', { asset: { type: 'image', path: 'uploads/u.png' } });
    const f = flow(
      [node('t', 'text', { prompt: 'a fox' }), picked, upload, node('v', 'video')],
      [edge('t', 'v', 'prompt'), edge('u', 'v', 'refs'), edge('i', 'v', 'refs')],
    );
    expect(resolveInputs(f, 'v')).toMatchObject({
      inputs: {
        prompt: [{ type: 'text', text: 'a fox' }],
        first: [],
        last: [],
        refs: [
          { type: 'image', path: 'uploads/u.png' },
          { type: 'image', path: 'scouts/old.png' },
        ],
        refVideos: [],
        refAudios: [],
      },
      problems: [],
    });
  });

  it('falls back to the newest ok generation and reports upstreams with nothing to give', () => {
    const failed = { ...okGeneration('bad', []), status: 'error' as const, error: 'boom' };
    const f = flow(
      [
        node('t', 'text'),
        node('i', 'image', { selected: 'gone', generations: [okGeneration('g1', [{ type: 'image', path: 'a.png' }])] }),
        node('e', 'image', { generations: [failed] }),
        node('v', 'video'),
      ],
      [edge('t', 'v', 'prompt'), edge('i', 'v', 'first'), edge('e', 'v', 'last')],
    );
    const { inputs, problems } = resolveInputs(f, 'v');
    expect(inputs['first']).toEqual([{ type: 'image', path: 'a.png' }]);
    expect(problems).toEqual([
      { port: 'prompt', node: 't', reason: 't is empty' },
      { port: 'last', node: 'e', reason: 'e has no generation yet' },
    ]);
  });

  it('says an upload holding a file of another type is not what the port takes', () => {
    const f = flow(
      [node('u', 'upload', { asset: { type: 'image', path: 'uploads/u.png' } }), node('e', 'upload'), node('x', 'upscale')],
      [edge('u', 'x', 'video'), edge('e', 'x', 'video')],
    );
    expect(resolveInputs(f, 'x').problems.map((one) => one.reason)).toEqual(['u is not a video', 'e has no file yet']);
  });
});

describe('nodeOptions', () => {
  it('derives params, defaults and limits from capabilities', () => {
    const video = nodeOptions('video', caps);
    expect(Object.keys(video.params)).toEqual(['quality', 'aspect', 'megapixels', 'seconds']);
    expect(video.params['quality']?.default).toBe('fh8');
    expect(video.params['seconds']?.options.map((o) => o.value)).toEqual([5, 8, 10, 15]);
    expect(video.limits).toEqual({ refs: 9, refVideos: 3, refAudios: 3 });
    expect(video.params['megapixels']?.default).toBe(1);
    expect(video.ranges).toEqual({ steps: { min: 1, max: 50, default: 8, integer: true } });
    expect(nodeOptions('image', caps).params['size']?.options.map((o) => o.value)).toEqual(['1344x768', '1664x928', '1024x1024', '768x1344']);
    expect(Object.keys(nodeOptions('image', caps, true).params)).toEqual(['image_model', 'size']);
    expect(nodeOptions('image', caps, true).params['size']?.default).toBe('source');
    const none = capabilitiesSchema.parse({ ...caps, state: { ...caps.state, image_models: [] } });
    expect(nodeOptions('image', none).params['image_model']?.default).toBeNull();
  });
});
