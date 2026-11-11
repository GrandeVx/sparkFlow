import type { Choice } from './options';
import type { Capabilities } from './studio';

// Hard-coded: Studio serves the limits of a clip's own size (`custom` of /api/state) but no list of sizes. These are
// the shapes and the megapixel steps the user works from.
export const videoAspects = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export const videoMegapixels = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.98, 1.0, 1.2, 1.5, 1.8, 2.0] as const;
// A new Video node's size: the largest at most 1.0 MP.
export const defaultMegapixels = 1.0;

// The width and height of a clip about `megapixels` large (a megapixel being 2^20 pixels) in `aspect` ("16:9"), each
// side the nearest multiple of 32: 1.0 at 16:9 is 1376 × 768.
export function videoSize(aspect: string, megapixels: number): { width: number; height: number } {
  const [w = 16, h = 9] = aspect.split(':').map(Number);
  const pixels = megapixels * 2 ** 20;
  const side = (one: number, other: number) => Math.round(Math.sqrt((pixels * one) / other) / 32) * 32;
  return { width: side(w, h), height: side(h, w) };
}

// Whether Studio takes a clip of `width` × `height` (app/server.py custom()).
export function videoSizeFits(custom: Capabilities['state']['custom'], width: number, height: number): boolean {
  if (custom === undefined) return false;
  const [low, high] = custom.sides;
  const side = (one: number) => one % 32 === 0 && one >= low && one <= high;
  return side(width) && side(height) && width * height <= custom.pixels;
}

// "1.0", "0.98".
export const megapixelText = (megapixels: number) => (Number.isInteger(megapixels * 10) ? megapixels.toFixed(1) : String(megapixels));

// The sizes of `aspect` Studio takes, by megapixels: "1.5 MP · 1664 × 928". A step that rounds to the same pixels
// as the one before (0.98 and 1.0 at 1:1) is left out.
export function videoSizes(aspect: string, custom: Capabilities['state']['custom']): Choice[] {
  return videoMegapixels.flatMap((megapixels, index) => {
    const { width, height } = videoSize(aspect, megapixels);
    const before = index > 0 ? videoSize(aspect, videoMegapixels[index - 1] ?? 0) : undefined;
    const repeated = before?.width === width && before.height === height;
    return videoSizeFits(custom, width, height) && !repeated ? [{ value: megapixels, label: `${megapixelText(megapixels)} MP · ${width} × ${height}` }] : [];
  });
}

// What a node that stores one of Studio's named presets (before sizes were chosen by shape and megapixels) shows and
// runs: the nearest shape, and the size of that shape nearest the preset's pixels (864 × 480 is 16:9 at 0.4 MP).
export function presetSize(size: readonly [number, number]): { aspect: string; megapixels: number } {
  const [width, height] = size;
  const ratio = (aspect: string) => {
    const [w = 1, h = 1] = aspect.split(':').map(Number);
    return Math.abs(Math.log(w / h / (width / height)));
  };
  const aspect = videoAspects.reduce((best, one) => (ratio(one) < ratio(best) ? one : best));
  const off = (megapixels: number) => {
    const one = videoSize(aspect, megapixels);
    return Math.abs(one.width * one.height - width * height);
  };
  const megapixels = videoMegapixels.reduce<number>((best, one) => (off(one) < off(best) ? one : best), defaultMegapixels);
  return { aspect, megapixels };
}
