import type { Flow, FlowNode, LlmProvider } from '@spark-flow/core';
import { edge, flow as makeFlow, node, pictureNode } from '@spark-flow/core/fixtures';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { createFlowStore, type FlowStore } from '../flows/store';
import { createRunner } from '../runner/runner';
import type { StudioClient } from '../studio-client';
import { llmClient, loadProviders } from './client';

const qwen: LlmProvider = { id: 'qwen38', label: 'Qwen3.8 Flash Next', baseUrl: 'http://llm.test:8888', model: 'qwen3.8-flash-next', vision: true };
const blind: LlmProvider = { id: 'small', label: 'Small', baseUrl: 'http://small.test', model: 'small-1', vision: false };

// An OpenAI-compatible server, as a fetch: `up` false is a stopped service. `hold` keeps answers back until aborted.
function openai(options: { up?: boolean; hold?: boolean; status?: number } = {}) {
  const asked: { url: string; body: { model: string; messages: { role: string; content: unknown }[]; stream: boolean } }[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    if (options.up === false) throw new TypeError('fetch failed');
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'qwen3.8-flash-next' }] });
    asked.push({ url, body: JSON.parse(String(init?.body)) });
    if (options.hold) {
      // As fetch does: an aborted signal rejects, now or when it aborts.
      return new Promise<Response>((_, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason);
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    if (options.status !== undefined) return Response.json({ error: { message: 'model not loaded' } }, { status: options.status });
    return Response.json({ choices: [{ message: { role: 'assistant', content: '<think>a bakery, so</think>\nFresh every dawn.' } }] });
  };
  return { fetchFn, asked };
}

// Studio is down: only `/files` answers, for the pictures an LLM node is shown.
const studioDown: StudioClient = {
  capabilities: () => Promise.reject(new TypeError('fetch failed')),
  submit: () => Promise.reject(new TypeError('fetch failed')),
  jobs: () => Promise.reject(new TypeError('fetch failed')),
  job: () => Promise.reject(new TypeError('fetch failed')),
  cancel: () => Promise.reject(new TypeError('fetch failed')),
  file: async (file) => ({ type: 'image/png', data: new TextEncoder().encode(`png:${file}`).buffer }),
};
const dataUrl = (file: string) => `data:image/png;base64,${Buffer.from(`png:${file}`).toString('base64')}`;
const request = (params: Record<string, unknown>) => ({ kind: 'llm', target: 'llm' as const, params: { provider: 'qwen38', model: 'qwen3.8-flash-next', images: [], ...params } });

describe('LLM client', () => {
  it('asks for a completion, not streamed, and keeps the answer without its thinking', async () => {
    const server = openai();
    const client = llmClient([qwen], server.fetchFn, studioDown.file);
    expect(await client.complete(request({ prompt: 'A tagline.' }), new AbortController().signal)).toBe('Fresh every dawn.');
    expect(server.asked).toEqual([
      {
        url: 'http://llm.test:8888/v1/chat/completions',
        body: { model: 'qwen3.8-flash-next', messages: [{ role: 'user', content: 'A tagline.' }], stream: false },
      },
    ]);
  });

  it('sends context as the system message and pictures inline, read from Studio', async () => {
    const server = openai();
    await llmClient([qwen], server.fetchFn, studioDown.file).complete(
      request({ prompt: 'Describe it.', system: 'A bakery.', images: ['scouts/a.png'] }),
      new AbortController().signal,
    );
    expect(server.asked[0]?.body.messages).toEqual([
      { role: 'system', content: 'A bakery.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe it.' },
          { type: 'image_url', image_url: { url: dataUrl('scouts/a.png') } },
        ],
      },
    ]);
  });

  it("says what went wrong in the provider's words, and whether it is reachable", async () => {
    const failing = llmClient([qwen], openai({ status: 503 }).fetchFn, studioDown.file);
    await expect(failing.complete(request({ prompt: 'x' }), new AbortController().signal)).rejects.toThrow(
      'Qwen3.8 Flash Next answered 503: model not loaded',
    );
    expect(await failing.reachable(qwen)).toBe(true);
    expect(await llmClient([qwen], openai({ up: false }).fetchFn, studioDown.file).reachable(qwen)).toBe(false);
  });

  it('stops asking when aborted', async () => {
    const controller = new AbortController();
    const asking = llmClient([qwen], openai({ hold: true }).fetchFn, studioDown.file).complete(request({ prompt: 'x' }), controller.signal);
    controller.abort();
    await expect(asking).rejects.toThrow();
  });

  it('reads the provider file: the example, none, or a refusal of a bad one', async () => {
    expect(loadProviders(path.join(import.meta.dirname, '../../llm-providers.example.json'))).toEqual([
      { id: 'qwen38', label: 'Qwen3.8 Flash Next', baseUrl: 'http://127.0.0.1:8888', model: 'qwen3.8-flash-next', vision: true },
    ]);
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-flow-llm-'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(loadProviders(path.join(dir, 'missing.json'))).toEqual([]);
    await writeFile(path.join(dir, 'bad.json'), JSON.stringify([{ ...qwen, baseUrl: 'ftp://x' }, qwen]));
    expect(() => loadProviders(path.join(dir, 'bad.json'))).toThrow(/Invalid LLM provider file/);
  });
});

describe('runner: an LLM node', () => {
  let store: FlowStore;
  let flowId = '';
  let stopped = new AbortController();
  const nodeOf = async (id = 'l'): Promise<FlowNode | undefined> => (await store.get(flowId))?.nodes.find((n) => n.id === id);
  const runnerWith = (server: ReturnType<typeof openai>, providers = [qwen]) =>
    createRunner({ store, studio: studioDown, llm: llmClient(providers, server.fetchFn, studioDown.file), pollMs: 1, signal: stopped.signal });
  async function seed(nodes: FlowNode[], edges: Flow['edges'] = []): Promise<void> {
    flowId = (await store.create('Test')).id;
    await store.update(flowId, () => makeFlow(nodes, edges, flowId));
  }

  beforeEach(async () => {
    stopped = new AbortController();
    store = createFlowStore(await mkdtemp(path.join(tmpdir(), 'spark-flow-llm-runner-')));
    await seed([node('c', 'text', { prompt: 'A bakery in Rome.' }), node('l', 'llm', { prompt: 'Write a tagline.' })], [edge('c', 'l', 'context')]);
  });
  afterEach(() => stopped.abort());

  it('records the answer as a text generation, with Studio down', async () => {
    const server = openai();
    const started = await runnerWith(server).run(flowId, 'l');
    expect(started).toMatchObject({ status: 202, body: { job: expect.stringMatching(/^llm-/) } });
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect((await nodeOf())?.generations[0]).toMatchObject({
      status: 'ok',
      assets: [{ type: 'text', text: 'Fresh every dawn.' }],
      request: { kind: 'llm', target: 'llm', params: { provider: 'qwen38', system: 'A bakery in Rome.', prompt: 'Write a tagline.' } },
      inputsHash: expect.any(String),
    });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('records nothing and says so when the provider is not running', async () => {
    expect(await runnerWith(openai({ up: false })).run(flowId, 'l')).toEqual({
      status: 503,
      body: { error: 'Qwen3.8 Flash Next is not running' },
    });
    expect(await nodeOf()).toMatchObject({ generations: [] });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('sends connected pictures when the provider sees, and refuses them when it does not', async () => {
    await seed([pictureNode('p'), node('l', 'llm', { prompt: 'Describe it.' })], [edge('p', 'l', 'images')]);
    const server = openai();
    await runnerWith(server).run(flowId, 'l');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect(JSON.stringify(server.asked[0]?.body.messages)).toContain(dataUrl('scouts/p.png'));
    expect(await runnerWith(openai(), [blind]).run(flowId, 'l')).toEqual({ status: 400, body: { error: 'Small does not take images' } });
  });

  it('cancels a request in flight', async () => {
    const runner = runnerWith(openai({ hold: true }));
    await runner.run(flowId, 'l');
    expect(await runner.cancel(flowId, 'l')).toMatchObject({ status: 202 });
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('cancelled'));
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('lists providers with whether each answers, without their address', async () => {
    const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], llm: llmClient([qwen], openai({ up: false }).fetchFn, studioDown.file) });
    expect(await (await app.request('/app-api/llm/providers')).json()).toEqual([
      { id: 'qwen38', label: 'Qwen3.8 Flash Next', model: 'qwen3.8-flash-next', vision: true, reachable: false },
    ]);
  });
});
