import { serveStatic } from '@hono/node-server/serve-static';
import { ownMediaNameSchema } from '@spark-flow/core';
import type { MiddlewareHandler } from 'hono';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
