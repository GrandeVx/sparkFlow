import type { VideoEngine, VideoEngineView } from '@spark-flow/core';
import { Hono } from 'hono';
import { serviceActions } from '../services/routes';
import type { Services } from '../services/service';
import type { ComfyClient } from './comfy';

// An engine as a service the server starts and stops (services/service.ts).
export type EngineService = VideoEngine & { engine: true };
export const engineService = (engine: VideoEngine): EngineService => ({ ...engine, engine: true });

const promptIdPattern = /^ltx-([0-9a-f-]{36})$/;

export function engineRoutes(comfy: ComfyClient, services: Services<EngineService>): Hono {
  const app = new Hono();
  // Each video engine, whether it answers now, and its service's state.
  app.get('/', async (c) => {
    const views: VideoEngineView[] = await Promise.all(
      comfy.engines.map(async (engine) => {
        const reachable = await comfy.reachable(engine);
        // Never undefined: an engine always has its start and stop commands.
        const service = (await services.view(engineService(engine), reachable)) ?? { state: 'stopped', since: new Date().toISOString() };
        return { id: engine.id, label: engine.label, reachable, service };
      }),
    );
    return c.json(views);
  });
  // Where a run is in the engine: queued (with how many before it), running, done or unknown. Only a run id of ours
  // is looked up.
  app.get('/:id/jobs/:jobId', async (c) => {
    const engine = comfy.engines.find((one) => one.id === c.req.param('id'));
    const promptId = promptIdPattern.exec(c.req.param('jobId'))?.[1];
    if (engine === undefined || promptId === undefined) return c.json({ error: 'Not found' }, 404);
    const place = await comfy.where(engine, promptId).catch((error: unknown) => {
      console.error(`[engines] reading where ${promptId} is on ${engine.label} failed:`, error);
      return null;
    });
    if (place === null) return c.json({ error: `${engine.label} is unreachable` }, 502);
    return c.json(place.state === 'queued' ? { state: 'queued', ahead: place.ahead } : { state: place.state });
  });
  app.route('/', serviceActions(services, comfy.engines.map((one) => one.id)));
  return app;
}
