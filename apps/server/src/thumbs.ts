import { assetFromPath, assetPathSchema, limiter, ownMediaName } from '@spark-flow/core';
import type { MiddlewareHandler } from 'hono';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { StudioFileError, type Download } from './download';
import { ran } from './ffprobe';
import type { CommandRunner } from './llm/command';

// The widths a thumb is made at: a node's input tile, a library slot, a node's picture. Any other width asked for
// snaps up to the next one (the widest past it), so a picture has at most three thumbs.
export const thumbWidths = [96, 384, 1024] as const;
export type ThumbWidth = (typeof thumbWidths)[number];
const widestWidth = 1024;
export const snapWidth = (width: number): ThumbWidth => thumbWidths.find((one) => one >= width) ?? widestWidth;

// Why there is no thumb: 404 when there is no such file, 502 when it could not be read or made.
export class ThumbError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 502,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

// A thumb is made of a picture, or of a clip's first frame (a player's poster): a path in Studio's data folder, or
// one of our own files (`@media/<name>`). Nothing else.
export function thumbable(path: string): boolean {
  if (!assetPathSchema.safeParse(path).success || (path.startsWith('@') && ownMediaName(path) === null)) return false;
  const type = assetFromPath(path)?.type;
  return type === 'image' || type === 'video';
}

// ffmpeg reads only the file (no other protocol a crafted file might name), takes its first frame and writes a WebP
// at most `width` px wide, keeping its shape and never wider than it was.
export const thumbArgs = (input: string, width: ThumbWidth, output: string) => [
  'ffmpeg', '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', input,
  '-frames:v', '1', '-vf', `scale=w='min(iw,${width})':h=-1:flags=lanczos`, '-c:v', 'libwebp', '-quality', '80', '-f', 'webp', '-y', output,
];

type ThumbsOptions = {
  // `<DATA_DIR>/thumbs`: the thumbs, and while one is made its download (`.<key>.src`) and its output (`.<key>.part`).
  dir: string;
  // `<DATA_DIR>/media`: our own files, read where they are.
  mediaDir: string;
  // A file of Studio's, through its `/files/` (with its own time and size limits).
  download: Download;
  run: CommandRunner;
  // For ffmpeg.
  timeoutMs?: number;
  // Past this, the thumbs used longest ago go.
  maxCacheBytes?: number;
  // Thumbs made at once: each holds a downloaded picture and ffmpeg's decoded one.
  atOnce?: number;
};

export type Thumbs = {
  // The file of the thumb of `path` at `width`, made the first time it is asked for. Rejects with a ThumbError.
  file(path: string, width: ThumbWidth): Promise<string>;
  // Removes the thumbs used longest ago until they weigh at most the cap; on start, also what a stop left half made.
  // Resolves with how many files went.
  prune(atStart?: boolean): Promise<number>;
};

// Studio's outputs never change under a path, nor do our own files (each a new name), so a thumb is kept by a hash of
// its path and width and never made again. A thumb's time is when it was last asked for: the oldest go first.
export function thumbKey(path: string, width: ThumbWidth): string {
  return createHash('sha256').update(`${width}\n${path}`).digest('hex').slice(0, 32);
}

export function createThumbs({ dir: given, mediaDir, download, run, timeoutMs = 60_000, maxCacheBytes = 2 * 2 ** 30, atOnce = 2 }: ThumbsOptions): Thumbs {
  // ffmpeg runs in another folder (CommandRunner): every path it is given is absolute.
  const dir = resolve(given);
  const limited = limiter(atOnce);
  // A thumb being looked up or made, so the requests for it at once share one.
  const making = new Map<string, Promise<string>>();
  // What the thumbs weigh, once a prune has counted them; undefined until then.
  let total: number | undefined;
  let pruning: Promise<number> | undefined;
  const never = new AbortController().signal;

  const used = (file: string) => {
    const now = new Date();
    return utimes(file, now, now).then(() => true, () => false);
  };

  const prune = (atStart = false): Promise<number> => {
    pruning ??= (async () => {
      const names = await readdir(dir).catch(() => []);
      const half = atStart ? names.filter((name) => name.startsWith('.')) : [];
      const thumbs = await Promise.all(
        names
          .filter((name) => name.endsWith('.webp') && !name.startsWith('.'))
          .map((name) => stat(join(dir, name)).then((info) => ({ name, size: info.size, time: info.mtimeMs }), () => null)),
      );
      const oldestFirst = thumbs.filter((one) => one !== null).toSorted((a, b) => a.time - b.time);
      const weight = oldestFirst.reduce((sum, one) => sum + one.size, 0);
      const over = oldestFirst.reduce<{ left: number; gone: string[] }>(
        (acc, one) => (acc.left > maxCacheBytes ? { left: acc.left - one.size, gone: [...acc.gone, one.name] } : acc),
        { left: weight, gone: [] },
      );
      await Promise.all([...half, ...over.gone].map((name) => rm(join(dir, name), { recursive: true, force: true })));
      total = over.left;
      return half.length + over.gone.length;
    })().finally(() => (pruning = undefined));
    return pruning;
  };

  const counted = (size: number) => {
    total = total === undefined ? undefined : total + size;
    if (total === undefined || total > maxCacheBytes) prune().catch((error: unknown) => console.error('[thumbs] pruning failed:', error));
  };

  // `widest`: the widest thumb of the same file, made of first, so a file is downloaded once for all its thumbs.
  const make = async (path: string, width: ThumbWidth, key: string, output: string, widest: string | null) => {
    await mkdir(dir, { recursive: true });
    const own = widest === null ? ownMediaName(path) : null;
    const fetched = widest === null && own === null;
    const input = widest ?? (own === null ? join(dir, `.${key}.src`) : join(resolve(mediaDir), own));
    const part = join(dir, `.${key}.part`);
    try {
      if (fetched) {
        await download(path, input, never).catch((error: unknown) => {
          if (error instanceof StudioFileError && error.status === 404) throw new ThumbError(`Studio has no file ${path}`, 404, { cause: error });
          throw new ThumbError(error instanceof Error ? error.message : `Downloading ${path} failed`, 502, { cause: error });
        });
      } else if (own !== null && !(await stat(input).then((info) => info.isFile(), () => false))) {
        throw new ThumbError(`There is no file ${path}`, 404);
      }
      await ran(run, thumbArgs(input, width, part), timeoutMs, never, 'Making the thumbnail').catch((error: unknown) => {
        throw new ThumbError(error instanceof Error ? error.message : 'Making the thumbnail failed', 502, { cause: error });
      });
      const size = await stat(part).then((info) => info.size, () => 0);
      if (size === 0) throw new ThumbError(`ffmpeg made no thumbnail of ${path}`, 502);
      await rename(part, output);
      counted(size);
      return output;
    } finally {
      await Promise.all([rm(part, { force: true }), fetched ? rm(input, { force: true }) : undefined]);
    }
  };

  const file = (path: string, width: ThumbWidth): Promise<string> => {
    const key = thumbKey(path, width);
    const known = making.get(key);
    if (known !== undefined) return known;
    const output = join(dir, `${key}.webp`);
    const found = (async () => {
      if (await used(output)) return output;
      // Outside the limit: the widest thumb takes a turn of its own.
      const widest = width === widestWidth ? null : await file(path, widestWidth);
      return limited(() => make(path, width, key, output, widest));
    })().finally(() => making.delete(key));
    making.set(key, found);
    return found;
  };

  return {
    file,
    prune,
  };
}

const querySchema = z.object({ path: assetPathSchema, w: z.coerce.number().positive() });

// `GET /app-api/thumbs?path=<asset path>&w=<width>`: the thumb as a WebP, kept by the browser for good (it never
// changes under its URL). As on `/files/`, a file opened here runs no script on our origin. No thumb: the error, as
// JSON; the page shows the file itself.
export function thumbRoute(thumbs: Thumbs): MiddlewareHandler {
  return async (c) => {
    const query = querySchema.safeParse(c.req.query());
    if (!query.success || !thumbable(query.data.path)) return c.json({ error: 'A picture or clip path and a width are needed' }, 400);
    const { path } = query.data;
    const width = snapWidth(query.data.w);
    const etag = `"${thumbKey(path, width)}"`;
    const headers = { 'cache-control': 'public, max-age=31536000, immutable', etag, 'content-security-policy': 'sandbox' };
    if (c.req.header('if-none-match') === etag) return c.body(null, 304, headers);
    try {
      const data = await readFile(await thumbs.file(path, width));
      return c.body(new Uint8Array(data), 200, { ...headers, 'content-type': 'image/webp' });
    } catch (error) {
      const status = error instanceof ThumbError ? error.status : 502;
      if (status === 502) console.error(`[thumbs] no thumbnail of ${path} at ${width} px:`, error);
      return c.json({ error: error instanceof Error ? error.message : 'No thumbnail' }, status);
    }
  };
}
