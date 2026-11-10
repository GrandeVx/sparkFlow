import type { LlmProviderView } from '@spark-flow/core';
import { Hono } from 'hono';
import type { LlmClient } from './client';

export function llmRoutes(llm: LlmClient): Hono {
  const app = new Hono();
  // Each configured LLM and whether it answers now. Nothing here starts or stops one.
  app.get('/providers', async (c) => {
    const views: LlmProviderView[] = await Promise.all(
      llm.providers.map(async (provider) => ({
        id: provider.id,
        label: provider.label,
        model: provider.model,
        vision: provider.vision,
        reachable: await llm.reachable(provider),
      })),
    );
    return c.json(views);
  });
  return app;
}
