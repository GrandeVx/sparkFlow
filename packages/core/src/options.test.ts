import { describe, expect, it } from 'vitest';
import { caps } from './fixtures';
import { modelCatalogue } from './catalogue';
import { clipEngine, editModelNotice, engineSteps, h3ImageModel, nodeOptions, paramValue, pictureSizeFits, pictureSizes, upscaleMethods } from './options';
import { capabilitiesSchema } from './studio';

const h3 = { id: h3ImageModel, label: 'MiniMax H3 Image', note: '6 steps, native high resolution image generation' };
const withH3 = capabilitiesSchema.parse({ ...caps, state: { ...caps.state, image_models: [...caps.state.image_models, h3] } });
const sizesOf = (params: Record<string, string>) => nodeOptions('image', withH3, false, params).params['size'];
const values = (model: string) => pictureSizes(model).map((size) => size.value);

describe('picture sizes', () => {
  it("keeps Studio's rule for a scout's size", () => {
    expect(pictureSizeFits('qwen', 2048, 2048)).toBe(true);
    expect(pictureSizeFits('qwen', 2064, 1024)).toBe(false);
    expect(pictureSizeFits('qwen', 1000, 1024)).toBe(false);
    expect(pictureSizeFits('qwen', 240, 1024)).toBe(false);
    expect(pictureSizeFits(h3ImageModel, 4096, 4096)).toBe(true);
    expect(pictureSizeFits(h3ImageModel, 5472, 3072)).toBe(true);
    expect(pictureSizeFits(h3ImageModel, 5504, 256)).toBe(false);
    // A multiple of 16 but not of 32.
    expect(pictureSizeFits(h3ImageModel, 1040, 1024)).toBe(false);
    // Each side fits; 5472 × 3200 is over 17 million pixels.
    expect(pictureSizeFits(h3ImageModel, 5472, 3200)).toBe(false);
  });

  it('offers every model only sizes that fit it, the large ones for MiniMax H3 Image only', () => {
    expect(values('qwen')).toEqual(['1344x768', '1664x928', '1024x1024', '768x1344']);
    expect(values(h3ImageModel)).toEqual([
      '1344x768', '1664x928', '2048x1152', '4096x2304',
      '1024x1024', '2048x2048', '4096x4096',
      '768x1344', '1152x2048', '2304x4096',
    ]);
    for (const model of ['qwen', h3ImageModel]) {
      for (const value of values(model)) {
        const [width = 0, height = 0] = String(value).split('x').map(Number);
        expect(pictureSizeFits(model, width, height)).toBe(true);
      }
    }
    expect(pictureSizes(h3ImageModel).find((size) => size.value === '4096x2304')).toEqual({
      value: '4096x2304',
      label: '16:9 4K',
      note: '4096 × 2304 · 9.4 MP',
    });
  });

  it("follows the node's model, and a size the new model cannot take falls back to its default", () => {
    expect(sizesOf({})?.options).toHaveLength(4);
    expect(sizesOf({ image_model: h3ImageModel })?.options).toHaveLength(10);
    const big = { image_model: 'qwen', size: '4096x4096' };
    expect(paramValue(big, 'size', sizesOf(big))).toBe('1344x768');
    expect(paramValue({ ...big, image_model: h3ImageModel }, 'size', sizesOf({ image_model: h3ImageModel }))).toBe('4096x4096');
  });

  it('does not offer MiniMax H3 Image for an edit, which Studio runs with Qwen only', () => {
    const editing = nodeOptions('image', withH3, true, { image_model: h3ImageModel }).params;
    expect(editing['image_model']?.options.map((option) => option.value)).toEqual(['qwen']);
    expect(paramValue({ image_model: h3ImageModel }, 'image_model', editing['image_model'])).toBe('qwen');
  });
});

describe('upscale options', () => {
  it('offers the ready methods, and the params of the chosen one', () => {
    const recavsr = nodeOptions('upscale', caps).params;
    expect(recavsr['backend']?.options.map((option) => option.value)).toEqual(['recavsr', 'h3']);
    expect(Object.keys(recavsr)).toEqual(['backend', 'scale', 'color_fix']);
    expect(recavsr['scale']?.options.map((option) => option.value)).toEqual([2, 4]);
    const h3up = nodeOptions('upscale', caps, false, { backend: 'h3' });
    expect(Object.keys(h3up.params)).toEqual(['backend', 'megapixels']);
    // Studio's default first.
    expect(h3up.params['megapixels']?.options.map((option) => option.value)).toEqual([2, 1, 3, 4]);
    expect(h3up.ranges).toEqual({ denoise: { min: 0, max: 0.4, default: 0.1, integer: false } });
    expect(nodeOptions('upscale', caps).ranges).toEqual({});
  });

  it('leaves out a method Studio cannot run', () => {
    const upscale = caps.actions?.upscale;
    const noRecavsr = capabilitiesSchema.parse({ ...caps, actions: { upscale: { ...upscale, recavsr_ready: false, recavsr_why: 'weights missing' } } });
    const params = nodeOptions('upscale', noRecavsr, false, { backend: 'recavsr' }).params;
    expect(params['backend']?.options.map((option) => option.value)).toEqual(['h3']);
    expect(Object.keys(params)).toEqual(['backend', 'megapixels']);
  });

  it('offers no method when Studio hides the upscale, and says when its actions could not be read', () => {
    const hidden = capabilitiesSchema.parse({ ...caps, actions: { upscale: { ...caps.actions?.upscale, ready: false, why: 'LoRA missing' } } });
    expect(upscaleMethods(hidden).map(({ ready, why }) => [ready, why])).toEqual([
      [false, 'LoRA missing'],
      [false, 'LoRA missing'],
    ]);
    expect(nodeOptions('upscale', hidden).params['backend']?.options).toEqual([]);
    expect(upscaleMethods({ ...caps, actions: undefined }).every((one) => one.why === "Could not read Studio's upscale methods")).toBe(true);
  });
});

describe('edit model notice', () => {
  it('says when an edit runs another model than the one chosen, and keeps the choice', () => {
    expect(editModelNotice(withH3, { image_model: h3ImageModel })).toBe('MiniMax H3 Image cannot edit pictures; this run uses Qwen 2.1 Turbo');
    expect(editModelNotice(withH3, { image_model: 'qwen' })).toBeNull();
    expect(editModelNotice(withH3, {})).toBeNull();
    // A model no longer installed: the edit runs Qwen too, and says why.
    expect(editModelNotice(withH3, { image_model: 'flux3k-fast' })).toBe('flux3k-fast is not installed in Studio; this run uses Qwen 2.1 Turbo');
    // Without pictures the chosen model runs again.
    expect(paramValue({ image_model: h3ImageModel }, 'image_model', nodeOptions('image', withH3, false).params['image_model'])).toBe(h3ImageModel);
  });

  it('shows an installed model an edit cannot use in the picker, with the reason', () => {
    const entries = modelCatalogue('image', withH3, undefined, true)?.entries ?? [];
    expect(entries.map(({ id, available, why }) => ({ id, available, why }))).toEqual([
      { id: 'qwen', available: true, why: undefined },
      { id: h3ImageModel, available: false, why: 'Cannot edit pictures' },
    ]);
    expect(modelCatalogue('image', withH3, undefined, false)?.entries.every((entry) => entry.available)).toBe(true);
  });
});

describe('video steps', () => {
  it("defaults to the engine's passes, and Ref2VA's 20 with references", () => {
    expect(engineSteps(caps, {}, false)).toBe(8);
    expect(engineSteps(caps, { quality: 'fh4' }, false)).toBe(4);
    expect(engineSteps(caps, { quality: 'h3' }, false)).toBe(20);
    expect(engineSteps(caps, { quality: 'fh4' }, true)).toBe(20);
    expect(nodeOptions('video', caps, false, { quality: 'fh4' }).ranges['steps']).toEqual({ min: 1, max: 50, default: 4, integer: true });
  });
});

describe('clipEngine', () => {
  it('says the passes a clip really runs: Ref2VA with references, passes set by hand first', () => {
    expect(clipEngine(caps, {}, false)).toBe('FastH3: 8 passes');
    expect(clipEngine(caps, {}, true)).toBe('MiniMax H3 Ref2VA: 20 passes');
    expect(clipEngine(caps, { steps: 12 }, true)).toBe('MiniMax H3 Ref2VA: 12 passes');
    expect(clipEngine(caps, { quality: 'fh4', steps: '' }, false)).toBe('FastH3: 4 passes');
  });
});
