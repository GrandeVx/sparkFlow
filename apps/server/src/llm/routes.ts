import type { LlmProviderView } from '@spark-flow/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { LlmClient } from './client';
import type { LlmServices } from './service';

// A stop's only option. The body may be empty.
const stopSchema = z.object({ force: z.boolean().optional() });

export function llmRoutes(llm: LlmClient, services?: LlmServices): Hono {
  const app = new Hono();
  // Each configured LLM, whether it answers now, and for one the server starts and stops, its state.
  app.get('/providers', async (c) => {
    const views: LlmProviderView[] = await Promise.all(
      llm.providers.map(async (provider) => {
        const reachable = await llm.reachable(provider);
        const service = await services?.view(provider, reachable);
        return {
          id: provider.id,
          label: provider.label,
          model: provider.model,
          vision: provider.vision,
          reachable,
          ...(service === undefined ? {} : { service }),
        };
      }),
    );
    return c.json(views);
  });
  if (services === undefined) return app;

  // Only the provider's id comes from the request: what runs is the config file's command. A body is at most a stop's
  // `{ "force": true }`.
  const small = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'The body is too large' }, 413) });
  app.post('/providers/:id/start', small, async (c) => {
    const { status, body } = await services.start(c.req.param('id'));
    return c.json(body, status);
  });
  app.post('/providers/:id/stop', small, async (c) => {
    const text = await c.req.text();
    const parsed = stopSchema.safeParse(text.trim() === '' ? {} : await Promise.resolve(text).then(JSON.parse).catch(() => null));
    if (!parsed.success) return c.json({ error: 'The body is { "force": true } or empty' }, 400);
    const { status, body } = await services.stop(c.req.param('id'), parsed.data.force === true);
    return c.json(body, status);
  });
  return app;
}
