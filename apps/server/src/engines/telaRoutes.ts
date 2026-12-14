import { Hono } from 'hono';
import type { TelaRunner } from './tela';

export function telaRoutes(tela: TelaRunner): Hono {
  const app = new Hono();

  app.get('/status', async (c) => c.json(await tela.detect()));

  app.get('/jobs/:jobId', (c) => {
    const progress = tela.progress(c.req.param('jobId'));
    return c.json(progress ? { state: 'running', ...progress } : { state: 'unknown' });
  });

  return app;
}
