import { useEffect, useState } from 'react';

// Studio's pictures are full size (4096 px wide, about 12 MB): drawn at a node's width, dozens of them make every
// frame of a pan or a drag slow, so the canvas shows each one through a copy `width` px wide, made once per page.
const thumbs = new Map<string, Promise<string>>();

// Pictures being made at once: each holds a full decoded picture for a moment.
const AT_ONCE = 2;
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(task: () => Promise<T>): Promise<T> {
  // A finished task hands its place to the next one waiting, so no new task slips in between.
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  }
}

async function make(src: string, width: number): Promise<string> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`reading ${src} failed (${res.status})`);
  const bitmap = await createImageBitmap(await res.blob());
  try {
    if (bitmap.width <= width) return src;
    const canvas = new OffscreenCanvas(width, Math.max(1, Math.round((bitmap.height * width) / bitmap.width)));
    const context = canvas.getContext('2d');
    if (context === null) return src;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }));
  } finally {
    bitmap.close();
  }
}

// The URL of picture `src` at most `width` px wide; `src` itself when it is no wider, or when it cannot be made.
export function thumbUrl(src: string, width: number): Promise<string> {
  const key = `${width} ${src}`;
  const known = thumbs.get(key);
  if (known !== undefined) return known;
  const made = limited(() => make(src, width)).catch((error: unknown) => {
    console.warn('[thumbs] showing the full picture:', error);
    return src;
  });
  thumbs.set(key, made);
  return made;
}

// `src` at most `width` px wide, once made; undefined until then, and while `src` is null.
export function useThumb(src: string | null, width: number): string | undefined {
  const [shown, setShown] = useState<{ key: string; url: string } | null>(null);
  const key = `${width} ${src}`;
  useEffect(() => {
    if (src === null) return;
    let live = true;
    void thumbUrl(src, width).then((url) => live && setShown({ key, url }));
    return () => {
      live = false;
    };
  }, [key, src, width]);
  return shown?.key === key ? shown.url : undefined;
}
