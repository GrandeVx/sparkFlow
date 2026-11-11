import type { LlmProvider } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { LlmClient } from '../llm/client';
import { createServices } from '../services/service';
import type { StudioClient } from '../studio-client';
import { comfyClient } from './comfy';
import { fakeComfy, ltxEngine } from './comfy.fake';
import { engineService, type EngineService } from './routes';

const qwen: LlmProvider = { id: 'qwen38', label: 'Qwen3.8', baseUrl: 'http://llm.test', model: 'q', vision: false, start: ['/bin/true'], stop: ['/bin/true'] };
const studio: Pick<StudioClient, 'jobs' | 'releaseMemory'> = { jobs: async () => [], releaseMemory: async () => ({ ok: true }) };

function appOf() {
  const comfy = fakeComfy();
  const client = comfyClient([ltxEngine], comfy.fetchFn, '/nonexistent');
  const llm: LlmClient = { providers: [qwen], reachable: async () => false, complete: () => Promise.reject(new Error('unused')) };
  const started: string[] = [];
  const services = createServices<LlmProvider | EngineService>({
    providers: [qwen, engineService(ltxEngine)],
    reachable: async (one) => ('engine' in one ? client.reachable(one) : false),
    studio,
    runs: { runsOn: () => 0, cancelRunsOn: () => undefined, studioActivity: async () => null },
    run: async (argv) => (started.push(argv.join(' ')), { code: 0, timedOut: false, output: '' }),
  });
  const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], llm, llmServices: services, comfy: client });
  return { app, comfy, client, started };
}

describe('engine routes', () => {
  it('lists each engine with whether it answers and its state', async () => {
    const { app, comfy } = appOf();
    expect(await (await app.request('/app-api/engines')).json()).toEqual([
      { id: 'ltx25', label: 'LTX-2.5', reachable: true, service: { state: 'running', since: expect.any(String) } },
    ]);
    comfy.state.up = false;
    expect(await (await app.request('/app-api/engines')).json()).toMatchObject([{ reachable: false, service: { state: 'stopped' } }]);
  });

  it("says where one of our runs is, and looks up nothing else", async () => {
    const { app, client } = appOf();
    const id = '00000000-0000-4000-8000-000000000001';
    await client.submit(ltxEngine, {}, id);
    expect(await (await app.request(`/app-api/engines/ltx25/jobs/ltx-${id}`)).json()).toEqual({ state: 'queued', ahead: 0 });
    expect((await app.request('/app-api/engines/ltx25/jobs/..%2Fhistory')).status).toBe(404);
    expect((await app.request(`/app-api/engines/nope/jobs/ltx-${id}`)).status).toBe(404);
  });

  it("starts and stops engines only, under their own path", async () => {
    const { app, started } = appOf();
    expect((await app.request('/app-api/engines/qwen38/start', { method: 'POST' })).status).toBe(404);
    expect((await app.request('/app-api/llm/providers/ltx25/start', { method: 'POST' })).status).toBe(404);
    expect(started).toEqual([]);
  });
});
