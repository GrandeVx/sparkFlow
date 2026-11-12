import { hfTokenBodySchema } from '@spark-flow/core';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Packages, PackageResult } from './installer';
import type { TokenStore } from './token';

const small = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'The body is too large' }, 413) });

// `/app-api/packages`: the model packages, and installing, cancelling, deleting and activating one. Only the id comes
// from the request: what is downloaded, and where, is the catalogue's. The actions take no body.
export function packageRoutes(packages: Packages): Hono {
  const app = new Hono();
  const answer = (c: Context, { status, body }: PackageResult) => c.json(body, status);
  app.get('/', async (c) => c.json(await packages.list()));
  app.post('/:id/install', small, async (c) => answer(c, await packages.install(c.req.param('id'))));
  app.post('/:id/cancel', small, async (c) => answer(c, await packages.cancel(c.req.param('id'))));
  app.post('/:id/activate', small, async (c) => answer(c, await packages.activate(c.req.param('id'))));
  app.delete('/:id', small, async (c) => answer(c, await packages.remove(c.req.param('id'))));
  return app;
}

// `/app-api/hf-token`: whether a Hugging Face token is set, setting it and clearing it. It is never sent back, and a
// refused body is not echoed.
export function tokenRoutes(tokens: TokenStore): Hono {
  const app = new Hono();
  app.get('/', async (c) => c.json({ set: (await tokens.get()) !== undefined }));
  app.put('/', small, async (c) => {
    const parsed = hfTokenBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'The body is { "token": "hf_…" }: 8 to 256 letters, digits, _ or -' }, 400);
    await tokens.set(parsed.data.token);
    console.info('[packages] Hugging Face token set');
    return c.json({ set: true });
  });
  app.delete('/', small, async (c) => {
    await tokens.clear();
    console.info('[packages] Hugging Face token cleared');
    return c.json({ set: false });
  });
  return app;
}
