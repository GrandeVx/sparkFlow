import { describe, expect, it } from 'vitest';
import type { Asset } from '../assets';
import { caps, node } from '../fixtures';
import type { FlowNode } from '../flow';
import { h3ImageModel } from '../options';
import { capabilitiesSchema, type Capabilities } from '../studio';
import { buildRequest } from './index';

const clip: Asset[] = [{ type: 'video', path: 'renders/clip.mp4' }];
const upscale = (params: FlowNode['params'] = {}) => node('u', 'upscale', { params: { seed: 7, ...params } });
const errorsOf = (built: ReturnType<typeof buildRequest>) => (built.ok ? [] : built.errors);
const withUpscale = (change: Record<string, unknown>): Capabilities =>
  capabilitiesSchema.parse({ ...caps, actions: { upscale: { ...caps.actions?.upscale, ...change } } });

describe('upscale adapter', () => {
  it('upscales with ReCaVSR by default, 2x with the wavelet colour fix', () => {
    expect(buildRequest(upscale(), { video: clip }, caps)).toEqual({
      ok: true,
      request: { kind: 'upscale', params: { video: 'renders/clip.mp4', backend: 'recavsr', scale: 2, color_fix: 'wavelet' } },
    });
    const chosen = buildRequest(upscale({ scale: 4, color_fix: 'adain', megapixels: 3 }), { video: clip }, caps);
    expect(chosen.ok && chosen.request.params).toEqual({ video: 'renders/clip.mp4', backend: 'recavsr', scale: 4, color_fix: 'adain' });
  });

  it("upscales with H3 to Studio's default size, and a re-draw strength where the node sets one", () => {
    const plain = buildRequest(upscale({ backend: 'h3', scale: 4 }), { video: clip }, caps);
    expect(plain.ok && plain.request.params).toEqual({ video: 'renders/clip.mp4', backend: 'h3', megapixels: 2 });
    const set = buildRequest(upscale({ backend: 'h3', megapixels: 1, denoise: '0.2' }), { video: clip }, caps);
    expect(set.ok && set.request.params).toEqual({ video: 'renders/clip.mp4', backend: 'h3', megapixels: 1, denoise: 0.2 });
  });

  it('refuses no video, unread actions, an upscale Studio does not offer, and a re-draw out of range', () => {
    expect(errorsOf(buildRequest(upscale(), {}, caps))).toEqual(['Connect a video to upscale']);
    expect(errorsOf(buildRequest(upscale(), { video: clip }, { ...caps, actions: undefined }))).toEqual([
      "Could not read Studio's upscale methods",
    ]);
    // Studio hides the whole action when it is not ready, ReCaVSR included.
    const none = withUpscale({ ready: false, why: 'the LoRA is missing', recavsr_ready: true });
    expect(errorsOf(buildRequest(upscale(), { video: clip }, none))).toEqual(['the LoRA is missing']);
    expect(errorsOf(buildRequest(upscale({ backend: 'h3', denoise: 0.5 }), { video: clip }, caps))).toEqual([
      'denoise is a number from 0 to 0.4',
    ]);
  });

  it('runs the method Studio can run when the chosen one is not ready', () => {
    const built = buildRequest(upscale({ backend: 'recavsr' }), { video: clip }, withUpscale({ recavsr_ready: false }));
    expect(built.ok && built.request.params['backend']).toBe('h3');
  });
});

describe('image adapter with MiniMax H3 Image', () => {
  const h3 = { id: h3ImageModel, label: 'MiniMax H3 Image', note: '6 steps' };
  const withH3 = capabilitiesSchema.parse({ ...caps, state: { ...caps.state, image_models: [...caps.state.image_models, h3] } });
  const image = (params: FlowNode['params']) => node('i', 'image', { prompt: 'a fox', params: { seed: 7, ...params } });

  it('sends a large size to H3, and falls back to the default size for a model that cannot take it', () => {
    const big = buildRequest(image({ image_model: h3ImageModel, size: '4096x2304' }), {}, withH3);
    expect(big.ok && big.request.params).toMatchObject({ image_model: h3ImageModel, width: 4096, height: 2304 });
    const qwen = buildRequest(image({ image_model: 'qwen', size: '4096x2304' }), {}, withH3);
    expect(qwen.ok && qwen.request.params).toMatchObject({ image_model: 'qwen', width: 1344, height: 768 });
  });
});
