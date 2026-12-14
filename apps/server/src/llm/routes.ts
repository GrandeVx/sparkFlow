import { llmEndpointsInputSchema, type LlmProvider, type LlmProviderView } from '@spark-flow/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { serviceActions } from '../services/routes';
import type { Services } from '../services/service';
import type { LlmClient } from './client';
import type { LlmSettingsStore } from './settings';

export function llmRoutes(llm: LlmClient, services?: Services<LlmProvider>, settings?: LlmSettingsStore): Hono {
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
  if (settings !== undefined) {
    app.get('/settings', (c) => c.json(settings.view()));
    app.put('/settings', async (c) => {
      let json: unknown;
      try {
        json = await c.req.json();
      } catch {
        return c.json({ error: 'The body is not JSON' }, 400);
      }
      const parsed = llmEndpointsInputSchema.safeParse(json);
      if (!parsed.success) return c.json({ error: z.prettifyError(parsed.error) }, 400);
      return c.json(await settings.save(parsed.data));
    });
  }
  if (services !== undefined) app.route('/providers', serviceActions(services, llm.providers.map((one) => one.id)));
  return app;
}
