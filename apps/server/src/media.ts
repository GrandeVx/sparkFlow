import { serveStatic } from '@hono/node-server/serve-static';
import { assetFromPath, ownMediaNameSchema } from '@spark-flow/core';
import type { MiddlewareHandler } from 'hono';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { ffprobe } from './ffprobe';
import type { CommandRunner } from './llm/command';

// Our own files (`<DATA_DIR>/media`, see core's ownMediaName) at `/app-api/media/<name>`, with Range as Studio's
// `/files/` has: only a name of ours is looked up, so no path leads out of the folder or to a work folder (`.mix-…`).
// As on the proxied `/files/`, a file opened here runs no script on our origin.
export function mediaFiles(dir: string): MiddlewareHandler {
  return async (c) => {
    const name = c.req.param('name') ?? '';
    if (!ownMediaNameSchema.safeParse(name).success) return c.json({ error: 'Not found' }, 404);
    c.header('content-security-policy', 'sandbox');
    const found = await serveStatic({ root: dir, path: name })(c, async () => {});
    return found ?? c.json({ error: 'Not found' }, 404);
  };
}

// What ffprobe says of one of our own files, as Studio's `/api/probe` says it of one of its own (core's
// studioProbeSchema): the page reads a clip's length so for a mixed Composition fed into another.
export function mediaProbe(dir: string, run: CommandRunner): MiddlewareHandler {
  return async (c) => {
    const name = c.req.param('name') ?? '';
    const file = join(resolve(dir), name);
    if (!ownMediaNameSchema.safeParse(name).success || !existsSync(file)) return c.json({ error: 'Not found' }, 404);
    try {
      const { width, height, duration, sound } = await ffprobe(run, file, 15_000, c.req.raw.signal);
      return c.json({ width, height, duration, sound });
    } catch (error) {
      console.error(`[media] probing ${name} failed:`, error);
      return c.json({ error: error instanceof Error ? error.message : 'ffprobe could not read the file' }, 400);
    }
  };
}

// Local standalone media upload (`POST /app-api/media/upload`): saves directly to `<DATA_DIR>/media/` without Studio.
export function mediaUpload(dir: string): MiddlewareHandler {
  return async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) return c.json({ error: 'No file provided' }, 400);
    if (assetFromPath(file.name) === null) return c.json({ error: `${file.name} is not a supported picture, clip or audio file` }, 400);
    const ext = extname(file.name).toLowerCase();
    const name = `upload-${randomBytes(8).toString('hex')}${ext}`;
    await mkdir(resolve(dir), { recursive: true });
    await writeFile(join(resolve(dir), name), Buffer.from(await file.arrayBuffer()));
    return c.json({ path: `@media/${name}` }, 201);
  };
}
