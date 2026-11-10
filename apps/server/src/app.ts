import { Hono } from 'hono';
import { studioRoutes } from './allowlist';
import { requestGuard } from './guard';
import { health } from './health';
import { studioProxy } from './proxy';

type AppOptions = {
  studioUrl: string;
  allowedHosts: readonly string[];
  fetch?: typeof fetch;
};

export function createApp({ studioUrl, allowedHosts, fetch: fetchFn = fetch }: AppOptions): Hono {
  const app = new Hono();
  app.use(requestGuard(allowedHosts));
  app.get('/health', health(studioUrl, fetchFn));

  const forward = studioProxy(studioUrl, fetchFn);
  for (const route of studioRoutes) {
    app.on(route.method, route.path, forward);
  }

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((error, c) => {
    console.error(`[server] ${c.req.method} ${c.req.path} failed:`, error);
    return c.json({ error: 'Internal server error' }, 500);
  });
  return app;
}
