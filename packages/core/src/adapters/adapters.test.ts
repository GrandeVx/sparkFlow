import { describe, expect, it } from 'vitest';
import type { Asset } from '../assets';
import { caps, node } from '../fixtures';
import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { buildRequest } from './index';

const pics = (n: number, folder = 'scouts'): Asset[] =>
  Array.from({ length: n }, (_, i) => ({ type: 'image', path: `${folder}/${i}.png` }));
const media = (type: 'video' | 'audio', n: number): Asset[] =>
  Array.from({ length: n }, (_, i) => ({ type, path: `uploads/${type}${i}` }));
const image = (extra: Partial<FlowNode> = {}) => node('i', 'image', { prompt: 'a fox', params: { seed: 7 }, ...extra });
const video = (extra: Partial<FlowNode> = {}) => node('v', 'video', { prompt: 'a fox', params: { seed: 7 }, ...extra });
const errorsOf = (built: ReturnType<typeof buildRequest>) => (built.ok ? [] : built.errors);

describe('image adapter', () => {
  it('makes a scout with defaults when no pictures are connected', () => {
    expect(buildRequest(image(), {}, caps)).toEqual({
      ok: true,
      request: {
        kind: 'scout',
        params: { prompt: 'a fox', count: 1, width: 1344, height: 768, image_model: 'qwen', seed: 7, preview: true },
      },
    });
  });

  it('takes a seed written as digits and refuses other text', () => {
    const built = buildRequest(image({ params: { seed: '17' } }), {}, caps);
    expect(built.ok && built.request.params['seed']).toBe(17);
    expect(errorsOf(buildRequest(image({ params: { seed: '1.5' } }), {}, caps))).toEqual(['seed is a whole number from 0']);
  });

  it('joins connected text before its own prompt', () => {
    const inputs: ResolvedInputs = { prompt: [{ type: 'text', text: 'in snow' }] };
    const built = buildRequest(image({ prompt: ' at dusk ' }), inputs, caps);
    expect(built.ok && built.request.params['prompt']).toBe('in snow\n\nat dusk');
  });

  it('makes an edit of the first picture with the others beside it', () => {
    const built = buildRequest(image(), { images: pics(3) }, caps);
    expect(built).toEqual({
      ok: true,
      request: {
        kind: 'edit',
        params: {
          image: 'scouts/0.png',
          images: ['scouts/1.png', 'scouts/2.png'],
          prompt: 'a fox',
          image_model: 'qwen',
          size: 'source',
          seed: 7,
          preview: true,
        },
      },
    });
  });

  it('refuses a missing prompt, too many pictures and a bad seed', () => {
    expect(errorsOf(buildRequest(image({ prompt: '' }), {}, caps))).toEqual(['Write a prompt or connect a Text node']);
    expect(errorsOf(buildRequest(image(), { images: pics(11) }, caps))).toEqual(['An edit takes at most 10 pictures']);
    expect(errorsOf(buildRequest(image({ params: { size: '1024x1024' } }), {}, caps))).toEqual(['seed is a whole number from 0']);
    const notReady = { ...caps, edit: { ...caps.edit, ready: false, why: 'no edit model', models: [] } };
    expect(errorsOf(buildRequest(image(), { images: pics(1) }, notReady))).toEqual([
      'no edit model',
      'Studio offers no image_model here',
    ]);
  });

  it('sends what the params bar shows: Studio\'s default for an option it no longer offers', () => {
    const stale = buildRequest(image({ params: { seed: 7, image_model: 'flux3k-fast', size: 'huge' } }), {}, caps);
    expect(stale.ok && stale.request.params).toMatchObject({ image_model: 'qwen', width: 1344, height: 768 });
  });

  it("edits with Qwen's base model the way Studio's edit page asks for it", () => {
    const full = { id: 'qwen-full', label: 'Qwen 2.1 Full', note: '40 steps' };
    const based = { state: { ...caps.state, image_models: [...caps.state.image_models, full] }, edit: { ...caps.edit, base: true } };
    const built = buildRequest(image({ params: { seed: 7, image_model: 'qwen-full' } }), { images: pics(1) }, based);
    expect(built.ok && built.request.params).toMatchObject({ image_model: 'qwen', base: true });
  });

  it('sends a chosen picture size, and an edit at about a resolution', () => {
    const square = buildRequest(image({ params: { seed: 7, size: '1024x1024' } }), {}, caps);
    expect(square.ok && square.request.params).toMatchObject({ width: 1024, height: 1024 });
    const edit = buildRequest(image({ params: { seed: 7, size: 768 } }), { images: pics(1) }, caps);
    expect(edit.ok && edit.request.params).toMatchObject({ size: 'model', resolution: 768 });
  });
});

describe('video adapter', () => {
  // A new node: 16:9 at 1.0 MP.
  const base = { prompt: 'a fox', preset: 'custom', width: 1376, height: 768, quality: 'fh8', seconds: 5, seed: 7, preview: true };
  const paramsOf = (built: ReturnType<typeof buildRequest>) => (built.ok ? built.request.params : {});

  it('makes text to video with defaults, and takes chosen options', () => {
    expect(buildRequest(video(), {}, caps)).toEqual({ ok: true, request: { kind: 'video', params: base } });
    const chosen = video({ params: { seed: 1, aspect: '9:16', megapixels: 0.4, quality: 'h3', seconds: 10, steps: 6 } });
    expect(paramsOf(buildRequest(chosen, {}, caps))).toMatchObject({ preset: 'custom', width: 480, height: 864, quality: 'h3', seconds: 10, seed: 1, steps: 6 });
    expect(errorsOf(buildRequest(video({ params: { seed: 1, steps: 60 } }), {}, caps))).toEqual(['steps is a whole number from 1 to 50']);
  });

  it('runs a node that stores a named preset at that preset\'s size', () => {
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'small' } }), {}, caps))).toMatchObject({ preset: 'custom', width: 864, height: 480 });
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'native' } }), {}, caps))).toMatchObject({ width: 1344, height: 768 });
    // 1280 × 720 is no 16:9 size of the ladder: the nearest is 1280 × 736.
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'p720' } }), {}, caps))).toMatchObject({ width: 1280, height: 736 });
    // A size chosen since wins.
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'small', megapixels: 2 } }), {}, caps))).toMatchObject({ width: 1920, height: 1088 });
  });

  it('sends a first and a last frame', () => {
    const built = buildRequest(video(), { first: pics(1, 'a'), last: pics(1, 'b') }, caps);
    expect(built).toEqual({
      ok: true,
      request: { kind: 'video', params: { ...base, image: 'a/0.png', last_image: 'b/0.png' } },
    });
  });

  it('sends references of every kind', () => {
    const built = buildRequest(
      video(),
      { refs: pics(2), refVideos: media('video', 1), refAudios: media('audio', 1) },
      caps,
    );
    expect(built).toEqual({
      ok: true,
      request: {
        kind: 'video',
        params: {
          ...base,
          references: ['scouts/0.png', 'scouts/1.png'],
          reference_videos: ['uploads/video0'],
          reference_audios: ['uploads/audio0'],
        },
      },
    });
  });

  it("enforces Studio's reference rules and limits", () => {
    expect(errorsOf(buildRequest(video(), { refs: pics(1), first: pics(1, 'a') }, caps))).toEqual([
      'References do not combine with a first or last frame',
    ]);
    expect(errorsOf(buildRequest(video(), { refAudios: media('audio', 1) }, caps))).toEqual([
      'Reference audio needs a reference picture or video beside it',
    ]);
    expect(errorsOf(buildRequest(video(), { refs: pics(10) }, caps))).toEqual(['At most 9 reference pictures']);
    expect(
      errorsOf(buildRequest(video(), { refs: pics(9), refVideos: media('video', 3), refAudios: media('audio', 1) }, caps)),
    ).toEqual(['At most 12 references in all']);
    expect(errorsOf(buildRequest(video(), { refVideos: media('video', 4) }, caps))).toEqual(['At most 3 reference videos']);
    const bare = { ...caps, state: { ...caps.state, ref2va: false, ref_media: false, last_frame: false } };
    expect(errorsOf(buildRequest(video(), { refVideos: media('video', 1), last: pics(1) }, bare))).toEqual([
      'Studio takes no last frame here',
      'References do not combine with a first or last frame',
      'MiniMax H3 Ref2VA is not installed in Studio',
      'Studio takes no reference videos or audio here',
    ]);
    const stale = buildRequest(video({ params: { seed: 7, seconds: 7 } }), {}, caps);
    expect(stale.ok && stale.request.params['seconds']).toBe(5);
  });
});

describe('buildRequest', () => {
  it('refuses node types that do not run', () => {
    expect(errorsOf(buildRequest(node('t', 'text'), {}, caps))).toEqual(['A text node does not run']);
  });
});
