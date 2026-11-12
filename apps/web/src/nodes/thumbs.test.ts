import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadThumb, thumbUrl } from './thumbs';

let loaded: string[] = [];

beforeEach(() => {
  loaded = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // A fake Image: the server has a thumb of every path but `missing.png`.
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        loaded = [...loaded, url];
        queueMicrotask(() => (url.includes('missing') ? this.onerror?.() : this.onload?.()));
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('canvas pictures through the server thumbs', () => {
  it('asks the server for a path at a width, once per page', async () => {
    const url = thumbUrl('renders/a b.png', 1024);
    expect(url).toBe('/app-api/thumbs?path=renders%2Fa+b.png&w=1024');
    expect(await loadThumb('renders/a b.png', 1024)).toBe(url);
    expect(await loadThumb('renders/a b.png', 1024)).toBe(url);
    expect(await loadThumb('@media/mix-a.mp4', 96)).toBe('/app-api/thumbs?path=%40media%2Fmix-a.mp4&w=96');
    expect(loaded).toEqual([url, '/app-api/thumbs?path=%40media%2Fmix-a.mp4&w=96']);
  });

  it('gives null when the server has no thumb, so the page shows the file itself', async () => {
    expect(await loadThumb('renders/missing.png', 96)).toBeNull();
  });
});
