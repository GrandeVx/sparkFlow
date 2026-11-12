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
import { imageBytesLimit, llmClient, loadServices, withoutThinking } from './client';

const qwen: LlmProvider = { id: 'qwen38', label: 'Qwen3.8 Flash Next', baseUrl: 'http://llm.test:8888', model: 'qwen3.8-flash-next', vision: true };
const blind: LlmProvider = { id: 'small', label: 'Small', baseUrl: 'http://small.test', model: 'small-1', vision: false };

// An OpenAI-compatible server, as a fetch: `up` false is a stopped service. `hold` keeps answers back until aborted.
function openai(options: { up?: boolean; hold?: boolean; status?: number; finish?: string } = {}) {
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
    const message = { role: 'assistant', content: '<think>a bakery, so</think>\nFresh every dawn.' };
    return Response.json({ choices: [{ message, finish_reason: options.finish ?? 'stop' }] });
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
  upload: async (_file, name) => `uploads/${name}`,
  file: async (file) => ({ type: 'image/png', data: new TextEncoder().encode(`png:${file}`).buffer }),
  probe: () => Promise.reject(new TypeError('fetch failed')),
  releaseMemory: () => Promise.reject(new TypeError('fetch failed')),
  compose: () => Promise.reject(new TypeError('fetch failed')),
};
const dataUrl = (file: string) => `data:image/png;base64,${Buffer.from(`png:${file}`).toString('base64')}`;
const request = (params: Record<string, unknown>) => ({ kind: 'llm', target: 'llm' as const, params: { provider: 'qwen38', model: 'qwen3.8-flash-next', images: [], ...params } });

describe('LLM client', () => {
  it('asks for a completion, not streamed, and keeps the answer without its thinking', async () => {
    const server = openai();
    const client = llmClient([qwen], server.fetchFn, studioDown.file);
    expect(await client.complete(request({ prompt: 'A tagline.' }), new AbortController().signal)).toEqual({
      text: 'Fresh every dawn.',
      truncated: false,
    });
    expect(server.asked).toEqual([
      {
        url: 'http://llm.test:8888/v1/chat/completions',
        body: { model: 'qwen3.8-flash-next', messages: [{ role: 'user', content: 'A tagline.' }], stream: false },
      },
    ]);
  });

  it('takes out only the reasoning that opens an answer, however its tags came', () => {
    expect(withoutThinking('<think>hm</think> Fresh.')).toBe('Fresh.');
    // The chat template opened the tag itself.
    expect(withoutThinking('so, a bakery</think>\nFresh.')).toBe('Fresh.');
    // Stopped while still reasoning: no answer at all.
    expect(withoutThinking('<think>so, a bakery, and')).toBe('');
    // A tag the answer itself writes stays, and so does everything after the reasoning.
    expect(withoutThinking('Wrap it in <think> and </think> tags.')).toBe('Wrap it in <think> and </think> tags.');
    expect(withoutThinking('<think>hm</think> Use <think> here.')).toBe('Use <think> here.');
  });

  it('says when an answer stopped at the length limit, and refuses pictures over the byte limit', async () => {
    const cut = llmClient([qwen], openai({ finish: 'length' }).fetchFn, studioDown.file);
    expect(await cut.complete(request({ prompt: 'x' }), new AbortController().signal)).toEqual({ text: 'Fresh every dawn.', truncated: true });
    const huge = llmClient([qwen], openai().fetchFn, async () => ({ type: 'image/png', data: new ArrayBuffer(imageBytesLimit * 0.6) }));
    await expect(huge.complete(request({ prompt: 'x', images: ['a.png', 'b.png'] }), new AbortController().signal)).rejects.toThrow(
      'The connected images are 24 MB; at most 20 MB in one request',
    );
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
    expect(loadServices(path.join(import.meta.dirname, '../../llm-providers.example.json')).llm).toEqual([
      { id: 'qwen38', label: 'Qwen3.8 Flash Next', baseUrl: 'http://127.0.0.1:8888', model: 'qwen3.8-flash-next', vision: true },
    ]);
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-flow-llm-'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(loadServices(path.join(dir, 'missing.json')).llm).toEqual([]);
    const refused = async (baseUrl: string) => {
      await writeFile(path.join(dir, 'bad.json'), JSON.stringify([{ ...qwen, baseUrl }]));
      return () => loadServices(path.join(dir, 'bad.json')).llm;
    };
    expect(await refused('ftp://llm.test')).toThrow(/Invalid LLM provider file .*bad\.json/);
    expect(await refused('http://user:secret@llm.test')).toThrow(/no credentials, query or hash/);
    expect(await refused('http://llm.test/?x=1')).toThrow(/no credentials, query or hash/);
    expect(await refused('http://llm.test/#x')).toThrow(/no credentials, query or hash/);
    expect(await refused('http://llm.test:8888/v1/')).toThrow(/ends before \/v1/);
    const commands = async (extra: Record<string, unknown>) => {
      await writeFile(path.join(dir, 'bad.json'), JSON.stringify([{ ...qwen, ...extra }]));
      return () => loadServices(path.join(dir, 'bad.json')).llm;
    };
    expect(await commands({ start: 'systemctl start x', stop: ['/bin/true'] })).toThrow(/Invalid LLM provider file/);
    expect(await commands({ start: ['systemctl', 'start'], stop: ['/bin/true'] })).toThrow(/absolute path/);
    expect(await commands({ start: ['/bin/true'] })).toThrow(/start and stop come together/);
    expect(await commands({ startTimeoutSec: 60 })).toThrow(/startTimeoutSec needs start/);
    expect(await commands({ unit: 'x.service' })).toThrow(/unit needs start/);
    for (const unit of ['-x.service', 'x.service --now', 'x', '../x.service', 'x;y.service']) {
      expect(await commands({ start: ['/bin/true'], stop: ['/bin/true'], unit }), unit).toThrow(/a unit is a systemd service name/);
    }
    expect((await commands({ start: ['/bin/true'], stop: ['/bin/true'], unit: 'qwen38-flash-supervisor.service' }))()).toMatchObject([
      { unit: 'qwen38-flash-supervisor.service' },
    ]);
    expect(loadServices(path.join(import.meta.dirname, '../../../../deploy/llm-providers.spark.json'))).toMatchObject({
      llm: [{ id: 'qwen38', start: ['/usr/bin/docker', 'start', 'qwen38-flash-next-tf-fp4-ab'], stop: ['/usr/bin/docker', 'stop', '-t', '30', 'qwen38-flash-next-tf-fp4-ab'] }],
      video: [
        {
          id: 'ltx25',
          baseUrl: 'http://127.0.0.1:8188',
          health: '/system_stats',
          start: ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'start', 'spark-flow-ltx.service'],
          stop: ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', 'spark-flow-ltx.service'],
          startTimeoutSec: 120,
          unit: 'spark-flow-ltx.service',
        },
      ],
    });
    // The object form: engines need their commands, and no id is used twice.
    const file = async (json: unknown) => {
      await writeFile(path.join(dir, 'bad.json'), JSON.stringify(json));
      return () => loadServices(path.join(dir, 'bad.json'));
    };
    const ltx = { id: 'ltx25', label: 'LTX-2.5', baseUrl: 'http://127.0.0.1:8188', health: '/system_stats', start: ['/bin/true'], stop: ['/bin/true'] };
    expect((await file({ video: [ltx] }))()).toEqual({ llm: [], video: [ltx] });
    expect(await file({ video: [{ ...ltx, start: undefined }] })).toThrow(/Invalid LLM provider file/);
    expect(await file({ video: [{ ...ltx, health: 'system_stats' }] })).toThrow(/a health path starts with \//);
    expect(await file({ llm: [{ ...qwen, id: 'ltx25' }], video: [ltx] })).toThrow(/service ids repeat/);
    expect((await commands({ start: ['/bin/true'], stop: ['/bin/false', 'x'], startTimeoutSec: 60 }))()).toMatchObject([
      { start: ['/bin/true'], stop: ['/bin/false', 'x'], startTimeoutSec: 60 },
    ]);
    expect(loadServices(path.join(dir, 'missing.json')).llm).toEqual([]);
    expect((await refused('http://llm.test/api'))()).toMatchObject([{ baseUrl: 'http://llm.test/api' }]);
    await writeFile(path.join(dir, 'broken.json'), '[{');
    expect(() => loadServices(path.join(dir, 'broken.json')).llm).toThrow(/^Invalid LLM provider file .*broken\.json: /);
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

  it('records that an answer was cut off at the length limit', async () => {
    await runnerWith(openai({ finish: 'length' })).run(flowId, 'l');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect((await nodeOf())?.generations[0]).toMatchObject({ status: 'ok', truncated: true });
  });

  it('after a restart, sends a request again only when the provider answers', async () => {
    const pending = { jobId: 'llm-1', request: request({ prompt: 'x' }), submittedAt: new Date().toISOString() };
    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'l' ? { ...n, pendingJob: pending } : n)) }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const down = openai({ up: false });
    await runnerWith(down).reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob).toBeUndefined());
    expect((await nodeOf())?.generations).toEqual([]);
    expect(down.asked).toEqual([]);

    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'l' ? { ...n, pendingJob: pending } : n)) }));
    const up = openai();
    await runnerWith(up).reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('ok'));
    expect(up.asked).toHaveLength(1);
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

  it("counts and cancels a provider's requests in flight, for a stop of the service", async () => {
    const runner = runnerWith(openai({ hold: true }));
    await runner.run(flowId, 'l');
    expect([runner.runsOn('qwen38'), runner.runsOn('small')]).toEqual([1, 0]);
    runner.cancelRunsOn('small');
    expect(runner.runsOn('qwen38')).toBe(1);
    runner.cancelRunsOn('qwen38');
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('cancelled'));
    expect(runner.runsOn('qwen38')).toBe(0);
  });

  it('lists providers with whether each answers, without their address', async () => {
    const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], llm: llmClient([qwen], openai({ up: false }).fetchFn, studioDown.file) });
    expect(await (await app.request('/app-api/llm/providers')).json()).toEqual([
      { id: 'qwen38', label: 'Qwen3.8 Flash Next', model: 'qwen3.8-flash-next', vision: true, reachable: false },
    ]);
  });
});
