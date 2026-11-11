import { serveStatic } from '@hono/node-server/serve-static';
import type { MiddlewareHandler } from 'hono';
import { existsSync, realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';

// Paths that are the server's own or Studio's: never a page, never a file of the web build.
const reserved = ['/api', '/files', '/app-api', '/health'];
const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
// A path under /assets/, or whose last part has an extension, names a file: when it is missing, it is a 404, not
// the app's page.
const namesFile = (path: string) => path.startsWith('/assets/') || /\.[A-Za-z0-9]+$/.test(path.slice(path.lastIndexOf('/') + 1));
// `.env`, `.git/`, `..`: nothing of the build is hidden, so a hidden name is never served, nor answered with the page.
const hidden = (path: string) => path.split('/').some((part) => part.startsWith('.'));

// The built web app (`vite build`'s output): its files, and `index.html` for any other GET so the app's routes load
// on a reload or a deep link. Vite names what is under `assets/` by its content, so those are cached for good;
// everything else, `index.html` above all, is checked again on each load. serveStatic refuses `..`, any
// percent-encoding and backslashes; a symlink is followed only to a file inside `dir`.
export function webApp(dir: string): MiddlewareHandler {
  if (!existsSync(join(dir, 'index.html'))) throw new Error(`WEB_DIR ${dir} has no index.html: build the web app first`);
  const root = realpathSync(dir);
  const index = realpathSync(join(root, 'index.html'));
  if (!index.startsWith(root + sep)) throw new Error(`WEB_DIR ${root}: index.html links outside it`);
  const files = serveStatic({ root });
  const page = serveStatic({ path: index });
  // Where the path really leads: inside `root`, missing (null), or outside (false).
  const inside = (path: string) =>
    realpath(join(root, path)).then(
      (real) => real === root || real.startsWith(root + sep),
      () => null,
    );
  return async (c, next) => {
    const path = c.req.path;
    if (reserved.some((prefix) => under(path, prefix))) return next();
    if (hidden(path) || (await inside(path)) === false) return next();
    c.header('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    const found = await files(c, async () => {});
    if (found !== undefined) return found;
    // A 404 or the page: neither is kept.
    c.header('cache-control', 'no-cache');
    return namesFile(path) ? next() : page(c, next);
  };
}
