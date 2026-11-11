import { describe, expect, it } from 'vitest';
import type { Asset } from '../assets';
import { caps, flow, node } from '../fixtures';
import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { estimateBody, sizeNote } from '../videoParams';
import { nodeOptions, paramValue, withParam } from '../options';
import { inputsHash } from '../stale';
import { capabilitiesSchema } from '../studio';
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

  it('sends a node from an older flow its named preset unchanged, until a shape or a size is chosen', () => {
    const p720 = video({ params: { seed: 7, preset: 'p720' } });
    expect(paramsOf(buildRequest(p720, {}, caps))).toEqual({ ...base, preset: 'p720', width: undefined, height: undefined });
    expect('width' in paramsOf(buildRequest(p720, {}, caps))).toBe(false);
    // Shown as it is: the preset is the size chosen.
    const size = nodeOptions('video', caps, false, p720.params).params['megapixels'];
    expect(size && paramValue(p720.params, 'megapixels', size)).toBe('p720');
    expect(size?.options[0]).toEqual({ value: 'p720', label: '1280 × 720', note: '720p 1280x720 (native)' });
    // A shape chosen moves it to a custom size near the preset's.
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'p720', aspect: '16:9' } }), {}, caps))).toMatchObject({ preset: 'custom', width: 1280, height: 736 });
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'p720', megapixels: 2 } }), {}, caps))).toMatchObject({ preset: 'custom', width: 1920, height: 1088 });
  });

  it("asks for a size equal to a named preset by its name, so Studio can tell its time, unless passes or looks are set", () => {
    const native = { seed: 7, megapixels: 0.98 };
    expect(paramsOf(buildRequest(video({ params: native }), {}, caps))).toEqual({ ...base, preset: 'native', width: undefined, height: undefined });
    expect(paramsOf(buildRequest(video({ params: { ...native, steps: 8 } }), {}, caps))).toMatchObject({ preset: 'custom', width: 1344, height: 768, steps: 8 });
    // p720's first picture is 1280 × 736: Studio crops it, so 1280 × 736 stays a custom size.
    expect(paramsOf(buildRequest(video({ params: { seed: 7, megapixels: 0.9 } }), {}, caps))).toMatchObject({ preset: 'custom', width: 1280, height: 736 });
  });

  it("runs a stored size Studio's lower limits no longer take at the largest that fits, and says so", () => {
    const lower = { ...caps, state: { ...caps.state, custom: { sides: [256, 2048] as [number, number], pixels: 1600 * 1000, steps: [1, 50] as [number, number] } } };
    const built = buildRequest(video({ params: { seed: 7, megapixels: 2 } }), {}, lower);
    expect(paramsOf(built)).toMatchObject({ preset: 'custom', width: 1664, height: 928 });
    expect(sizeNote(lower, { megapixels: 2 })).toBe("Studio's limit is lower now: using 1.5 MP");
    expect(sizeNote(caps, { megapixels: 2 })).toBeNull();
    const one = (with2: typeof caps) => inputsHash(flow([node('v', 'video', { params: { megapixels: 2 } })]), 'v', with2);
    expect(one(lower)).not.toBe(one(caps));
    expect(one(caps)).toBe(inputsHash(flow([node('v', 'video', { params: { megapixels: 2 } })]), 'v'));
  });

  it("falls back to Studio's named presets without custom sizes", () => {
    const old = capabilitiesSchema.parse({ ...caps, state: { ...caps.state, custom: 'unreadable' } });
    expect(old.state.custom).toBeUndefined();
    expect(Object.keys(nodeOptions('video', old).params)).toEqual(['quality', 'preset', 'seconds']);
    expect(paramsOf(buildRequest(video(), {}, old))).toEqual({ ...base, preset: 'small', width: undefined, height: undefined });
    expect(paramsOf(buildRequest(video({ params: { seed: 7, preset: 'native', megapixels: 2 } }), {}, old))).toMatchObject({ preset: 'native' });
    expect(sizeNote(old, {})).toBe('Studio offers no custom sizes now: using its named sizes');
  });

  it('clears passes set by hand when the engine changes', () => {
    expect(withParam('video', { quality: 'fh8', steps: 8, seed: 1 }, 'quality', 'fh4')).toEqual({ quality: 'fh4', seed: 1 });
    expect(withParam('video', { quality: 'fh8', steps: 8 }, 'quality', 'fh8')).toEqual({ quality: 'fh8', steps: 8 });
    expect(withParam('video', { quality: 'fh8', steps: 8 }, 'seconds', 10)).toEqual({ quality: 'fh8', steps: 8, seconds: 10 });
    expect(withParam('music', { engine: 'a', steps: 30 }, 'engine', 'b')).toEqual({ engine: 'b', steps: 30 });
  });

  it("gives Studio's estimate the named preset a plain clip runs at, and nothing for a custom one", () => {
    const inputs = { first: false, references: 0, media: false };
    expect(estimateBody(caps, video({ params: { megapixels: 0.4 } }), inputs)).toEqual({
      kind: 'video', preset: 'small', quality: 'fh8', seconds: 5, text_only: true, referenced: false, ref_media: false, references: 0,
    });
    expect(estimateBody(caps, video(), inputs)).toBeNull();
    expect(estimateBody(caps, video({ params: { megapixels: 0.4 }, looks: [{ id: 'vh5tape-vhs', strength: 1 }] }), inputs)).toBeNull();
    expect(estimateBody(caps, video({ params: { megapixels: 0.4 } }), { first: true, references: 0, media: false })?.['text_only']).toBe(false);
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
