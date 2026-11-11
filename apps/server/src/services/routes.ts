import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { Service, Services } from './service';

// A stop's only option. The body may be empty.
const stopSchema = z.object({ force: z.boolean().optional() });

// `POST /:id/start` and `POST /:id/stop` for the services among `ids`. Only the id comes from the request: what runs
// is the config file's command. A body is at most a stop's `{ "force": true }`.
export function serviceActions<P extends Service>(services: Services<P>, ids: readonly string[]): Hono {
  const app = new Hono();
  const small = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'The body is too large' }, 413) });
  const known = (id: string) => ids.includes(id);
  app.post('/:id/start', small, async (c) => {
    if (!known(c.req.param('id'))) return c.json({ error: 'Not found' }, 404);
    const { status, body } = await services.start(c.req.param('id'));
    return c.json(body, status);
  });
  app.post('/:id/stop', small, async (c) => {
    if (!known(c.req.param('id'))) return c.json({ error: 'Not found' }, 404);
    const text = await c.req.text();
    const parsed = stopSchema.safeParse(text.trim() === '' ? {} : await Promise.resolve(text).then(JSON.parse).catch(() => null));
    if (!parsed.success) return c.json({ error: 'The body is { "force": true } or empty' }, 400);
    const { status, body } = await services.stop(c.req.param('id'), parsed.data.force === true);
    return c.json(body, status);
  });
  return app;
}
