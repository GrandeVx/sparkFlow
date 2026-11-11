import { describe, expect, it } from 'vitest';
import { caps } from './fixtures';
import { h3ImageModel, nodeOptions, paramValue, pictureSizeFits, pictureSizes, upscaleMethods } from './options';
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
