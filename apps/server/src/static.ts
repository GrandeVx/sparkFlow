import { serveStatic } from '@hono/node-server/serve-static';
import type { MiddlewareHandler } from 'hono';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Paths that are the server's own or Studio's: never a page, never a file of the web build.
const reserved = ['/api', '/files', '/app-api', '/health'];
const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
// A path under /assets/, or whose last part has an extension, names a file: when it is missing, it is a 404, not
// the app's page.
const namesFile = (path: string) => path.startsWith('/assets/') || /\.[A-Za-z0-9]+$/.test(path.slice(path.lastIndexOf('/') + 1));

// The built web app (`vite build`'s output): its files, and `index.html` for any other GET so the app's routes load
// on a reload or a deep link. Vite names what is under `assets/` by its content, so those are cached for good;
// everything else, `index.html` above all, is checked again on each load. serveStatic refuses `..`, any percent-encoding
// and backslashes, so nothing outside `dir` is read.
export function webApp(dir: string): MiddlewareHandler {
  const root = resolve(dir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) throw new Error(`WEB_DIR ${root} has no index.html: build the web app first`);
  const files = serveStatic({ root });
  const page = serveStatic({ path: index });
  return async (c, next) => {
    const path = c.req.path;
    if (reserved.some((prefix) => under(path, prefix))) return next();
    c.header('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    const found = await files(c, async () => {});
    if (found !== undefined) return found;
    // A 404 or the page: neither is kept.
    c.header('cache-control', 'no-cache');
    return namesFile(path) ? next() : page(c, next);
  };
}
