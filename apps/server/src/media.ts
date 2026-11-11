import { serveStatic } from '@hono/node-server/serve-static';
import { ownMediaNameSchema } from '@spark-flow/core';
import type { MiddlewareHandler } from 'hono';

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
