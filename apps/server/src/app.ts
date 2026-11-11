import { Hono } from 'hono';
import { studioRoutes } from './allowlist';
import { flowRoutes } from './flows/routes';
import type { FlowStore } from './flows/store';
import { requestGuard } from './guard';
import { health } from './health';
import type { LlmClient } from './llm/client';
import { llmRoutes } from './llm/routes';
import type { LlmServices } from './llm/service';
import { memoryRelease } from './memory';
import { studioProxy } from './proxy';
import type { Runner } from './runner/runner';
import { webApp } from './static';

type AppOptions = {
  studioUrl: string;
  allowedHosts: readonly string[];
  fetch?: typeof fetch;
  // Flow storage and the runner; left out by tests of the proxy alone.
  flows?: { store: FlowStore; runner: Runner };
  llm?: LlmClient;
  // Starts and stops the LLM services that have commands.
  llmServices?: LlmServices;
  // The built web app, served for every path that is not the API's; none in dev, where Vite serves it.
  webDir?: string | undefined;
};

export function createApp({ studioUrl, allowedHosts, fetch: fetchFn = fetch, flows, llm, llmServices, webDir }: AppOptions): Hono {
  const app = new Hono();
  app.use(requestGuard(allowedHosts));
  app.get('/health', health(studioUrl, fetchFn));
  if (flows) app.route('/app-api/flows', flowRoutes(flows.store, flows.runner));
  if (llm) app.route('/app-api/llm', llmRoutes(llm, llmServices));
  app.post('/app-api/memory/release', memoryRelease(studioUrl, fetchFn));

  const forward = studioProxy(studioUrl, fetchFn);
  for (const route of studioRoutes) {
    app.on(route.method, route.path, forward);
  }
  if (webDir !== undefined) app.get('*', webApp(webDir));

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((error, c) => {
    console.error(`[server] ${c.req.method} ${c.req.path} failed:`, error);
    return c.json({ error: 'Internal server error' }, 500);
  });
  return app;
}
