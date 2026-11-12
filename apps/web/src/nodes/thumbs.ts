import { useEffect, useState } from 'react';

// Studio's pictures are full size (4096 px wide, about 12 MB): the canvas shows each one, and each clip's first frame,
// through a small WebP the server makes once (apps/server thumbs.ts) at 96, 384 or 1024 px wide, which the browser
// keeps for good.
export const thumbUrl = (path: string, width: number) => `/app-api/thumbs?${new URLSearchParams({ path, w: String(width) })}`;

const thumbs = new Map<string, Promise<string | null>>();

// The thumb's URL once the browser holds it, or null when the server has none (the page shows the file itself).
export function loadThumb(path: string, width: number): Promise<string | null> {
  const url = thumbUrl(path, width);
  const known = thumbs.get(url);
  if (known !== undefined) return known;
  const loaded = new Promise<string | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(url);
    image.onerror = () => {
      console.warn(`[thumbs] no thumbnail of ${path}, showing the file itself`);
      resolve(null);
    };
    image.src = url;
  });
  thumbs.set(url, loaded);
  return loaded;
}

// The thumb of `path` at `width`: undefined until it is loaded (and while `path` is null), null when there is none.
export function useThumb(path: string | null, width: number): string | null | undefined {
  const [shown, setShown] = useState<{ key: string; url: string | null } | null>(null);
  const key = `${width} ${path}`;
  useEffect(() => {
    if (path === null) return;
    let live = true;
    void loadThumb(path, width).then((url) => live && setShown({ key, url }));
    return () => {
      live = false;
    };
  }, [key, path, width]);
  return shown?.key === key ? shown.url : undefined;
}
