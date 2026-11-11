import { describe, expect, it } from 'vitest';
import { caps } from './fixtures';
import { presetSize, videoSize, videoSizeFits, videoSizes } from './videoSize';

// The sizes the user works from, at 16:9.
const ladder: [number, number, number][] = [
  [0.2, 608, 352],
  [0.3, 736, 416],
  [0.4, 864, 480],
  [0.5, 960, 544],
  [0.6, 1056, 608],
  [0.7, 1152, 640],
  [0.8, 1216, 672],
  [0.9, 1280, 736],
  [0.98, 1344, 768],
  [1.0, 1376, 768],
  [1.2, 1504, 832],
  [1.5, 1664, 928],
  [1.8, 1824, 1024],
  [2.0, 1920, 1088],
];

describe('video sizes', () => {
  it.each(ladder)('makes %s MP at 16:9 %i × %i', (megapixels, width, height) => {
    expect(videoSize('16:9', megapixels)).toEqual({ width, height });
    // The same size on its side.
    expect(videoSize('9:16', megapixels)).toEqual({ width: height, height: width });
  });

  it('keeps the other shapes in multiples of 32 near their megapixels', () => {
    expect(videoSize('1:1', 1.0)).toEqual({ width: 1024, height: 1024 });
    expect(videoSize('4:3', 1.0)).toEqual({ width: 1184, height: 896 });
    expect(videoSize('3:4', 0.4)).toEqual({ width: 576, height: 736 });
  });

  it("offers only the sizes within Studio's limits, labelled with megapixels and pixels", () => {
    expect(videoSizes('16:9', caps.state.custom)).toHaveLength(14);
    expect(videoSizes('16:9', caps.state.custom).at(-1)).toEqual({ value: 2, label: '2.0 MP · 1920 × 1088' });
    const tight = { sides: [256, 1536] as [number, number], pixels: 1344 * 768, steps: [1, 50] as [number, number] };
    expect(videoSizes('16:9', tight).map((size) => size.value)).toEqual([0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.98]);
    // 1024 × 1024 is over the pixels.
    expect(videoSizes('1:1', tight).at(-1)?.label).toBe('0.9 MP · 960 × 960');
    expect(videoSizes('16:9', undefined)).toEqual([]);
  });

  it('leaves out a step that gives the same pixels as the one before, for every shape', () => {
    expect(videoSizes('1:1', caps.state.custom).map((size) => size.label)).toContain('0.98 MP · 1024 × 1024');
    expect(videoSizes('1:1', caps.state.custom).map((size) => size.value)).not.toContain(1);
    for (const aspect of ['16:9', '9:16', '1:1', '4:3', '3:4']) {
      const labels = videoSizes(aspect, caps.state.custom).map((size) => String(size.label).split(' · ')[1]);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it("keeps each side within Studio's sides, whatever the pixels allow", () => {
    const sides = { sides: [256, 1024] as [number, number], pixels: 10_000_000, steps: [1, 50] as [number, number] };
    expect(videoSizeFits(sides, 1024, 576)).toBe(true);
    expect(videoSizeFits(sides, 1056, 608)).toBe(false);
    expect(videoSizeFits(sides, 224, 384)).toBe(false);
    // 0.6 MP at 16:9 is 1056 wide: over the side, though far under the pixels.
    expect(videoSizes('16:9', sides).map((size) => size.value)).toEqual([0.2, 0.3, 0.4, 0.5]);
  });

  it("maps Studio's named presets to the nearest shape and size", () => {
    expect(presetSize([864, 480])).toEqual({ aspect: '16:9', megapixels: 0.4 });
    expect(presetSize([1344, 768])).toEqual({ aspect: '16:9', megapixels: 0.98 });
    expect(presetSize([1376, 768])).toEqual({ aspect: '16:9', megapixels: 1.0 });
    expect(presetSize([1280, 720])).toEqual({ aspect: '16:9', megapixels: 0.9 });
  });
});
