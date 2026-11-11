import type { LlmProvider, LlmProviderView } from '@spark-flow/core';
import { Hono } from 'hono';
import { serviceActions } from '../services/routes';
import type { Services } from '../services/service';
import type { LlmClient } from './client';

export function llmRoutes(llm: LlmClient, services?: Services<LlmProvider>): Hono {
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
  if (services !== undefined) app.route('/providers', serviceActions(services, llm.providers.map((one) => one.id)));
  return app;
}
