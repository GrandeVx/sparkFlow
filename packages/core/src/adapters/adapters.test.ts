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
        params: { prompt: 'a fox', count: 1, preset: 'small', image_model: 'qwen', seed: 7, preview: true },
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
          seed: 7,
          preview: true,
        },
      },
    });
  });

  it('refuses a missing prompt, too many pictures, unknown options and a bad seed', () => {
    expect(errorsOf(buildRequest(image({ prompt: '' }), {}, caps))).toEqual(['Write a prompt or connect a Text node']);
    expect(errorsOf(buildRequest(image(), { images: pics(11) }, caps))).toEqual(['An edit takes at most 10 pictures']);
    expect(errorsOf(buildRequest(image({ params: { seed: 7, image_model: 'flux3k-fast' } }), {}, caps))).toEqual([
      'Studio does not offer image_model flux3k-fast',
    ]);
    expect(errorsOf(buildRequest(image({ params: { preset: 'huge' } }), {}, caps))).toEqual([
      'seed is a whole number from 0',
      'Studio does not offer preset huge',
    ]);
    const notReady = { ...caps, edit: { ...caps.edit, ready: false, why: 'no edit model', models: [] } };
    expect(errorsOf(buildRequest(image(), { images: pics(1) }, notReady))).toEqual([
      'no edit model',
      'Studio offers no image_model here',
    ]);
  });
});

describe('video adapter', () => {
  const base = { prompt: 'a fox', preset: 'small', quality: 'fh8', seconds: 5, seed: 7, preview: true };

  it('makes text to video with defaults, and takes chosen options', () => {
    expect(buildRequest(video(), {}, caps)).toEqual({ ok: true, request: { kind: 'video', params: base } });
    const chosen = video({ params: { seed: 1, preset: 'p720', quality: 'h3', seconds: 10 } });
    const built = buildRequest(chosen, {}, caps);
    expect(built.ok && built.request.params).toMatchObject({ preset: 'p720', quality: 'h3', seconds: 10, seed: 1 });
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
    expect(errorsOf(buildRequest(video({ params: { seed: 7, seconds: 7 } }), {}, caps))).toEqual([
      'Studio does not offer seconds 7',
    ]);
  });
});

describe('buildRequest', () => {
  it('refuses node types that do not run', () => {
    expect(errorsOf(buildRequest(node('t', 'text'), {}, caps))).toEqual(['A text node does not run']);
  });
});
