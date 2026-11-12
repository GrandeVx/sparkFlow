import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { thumbUrl } from './thumbs';

const widths: Record<string, number> = { '/files/big.png': 4096, '/files/small.png': 512 };
let fetched: string[] = [];
let drawn: { width: number; height: number }[] = [];

beforeEach(() => {
  fetched = [];
  drawn = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', (url: string) => {
    fetched = [...fetched, url];
    return Promise.resolve(url in widths ? new Response(url) : new Response('', { status: 404 }));
  });
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const width = widths[await blob.text()] ?? 0;
    return { width, height: (width * 9) / 16, close: () => undefined };
  });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {
        drawn = [...drawn, { width, height }];
      }
      getContext = () => ({ drawImage: () => undefined });
      convertToBlob = () => Promise.resolve(new Blob(['webp']));
    },
  );
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:thumb' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('canvas pictures through a smaller copy', () => {
  it('makes a full-size picture smaller once, keeping its shape, and gives a small one as it is', async () => {
    expect(await thumbUrl('/files/big.png', 1024)).toBe('blob:thumb');
    expect(drawn).toEqual([{ width: 1024, height: 576 }]);
    expect(await thumbUrl('/files/big.png', 1024)).toBe('blob:thumb');
    expect(fetched).toEqual(['/files/big.png']);
    expect(await thumbUrl('/files/small.png', 1024)).toBe('/files/small.png');
  });

  it('shows the picture itself when it cannot read it', async () => {
    expect(await thumbUrl('/files/missing.png', 96)).toBe('/files/missing.png');
  });
});
