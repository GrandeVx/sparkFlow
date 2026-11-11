import type { Flow, FlowNode } from '@spark-flow/core';
import { caps, edge, flow as makeFlow, node, pictureNode } from '@spark-flow/core/fixtures';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comfyClient } from '../engines/comfy';
import { fakeComfy, ltxEngine } from '../engines/comfy.fake';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { StudioClient } from '../studio-client';
import { createRunner } from './runner';

// A Studio that must not be asked anything: an LTX run needs none of it.
const studio = new Proxy({} as StudioClient, {
  get: (_, name) => () => Promise.reject(new Error(`Studio was asked ${String(name)}`)),
});

let store: FlowStore;
let comfy: ReturnType<typeof fakeComfy>;
let mediaDir = '';
let flowId = '';
let stopped = new AbortController();

const runnerOf = (over: Partial<Parameters<typeof createRunner>[0]> = {}) =>
  createRunner({ store, studio, comfy: comfyClient([ltxEngine], comfy.fetchFn, mediaDir), pollMs: 1, seed: () => 42, signal: stopped.signal, ...over });
const nodeOf = async (id = 'v'): Promise<FlowNode | undefined> => (await store.get(flowId))?.nodes.find((one) => one.id === id);
const promptId = async () => (await nodeOf())?.pendingJob?.jobId.replace(/^ltx-/, '') ?? '';
const ltxNode = (params = {}, extra: Partial<FlowNode> = {}) => node('v', 'video', { prompt: 'A fox in the snow.', params: { quality: 'ltx25', ...params }, ...extra });

async function seed(nodes: FlowNode[], edges: Flow['edges'] = []): Promise<void> {
  flowId = (await store.create('Test')).id;
  await store.update(flowId, () => makeFlow(nodes, edges, flowId));
}

beforeEach(async () => {
  stopped = new AbortController();
  store = createFlowStore(await mkdtemp(path.join(tmpdir(), 'spark-flow-ltx-runner-')));
  mediaDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-ltx-media-'));
  comfy = fakeComfy();
  await seed([ltxNode()]);
});
afterEach(() => {
  stopped.abort();
  vi.restoreAllMocks();
});

describe('runner: a Video node on LTX-2.5', () => {
  it('queues the workflow under the recorded prompt id, follows it and records the clip saved in our media folder', async () => {
    const runner = runnerOf();
    const started = await runner.run(flowId, 'v');
    expect(started).toMatchObject({ status: 202, body: { job: expect.stringMatching(/^ltx-[0-9a-f-]{36}$/) } });
    const id = await promptId();
    expect(comfy.queued()).toEqual([id]);
    expect(comfy.sent(id)).toMatchObject({ '2': { inputs: { text: 'A fox in the snow.' } }, '5': { inputs: { width: 1280, height: 704, length: 121 } }, '8': { inputs: { seed: 42, steps: 8, cfg: 1 } } });
    // Not Studio's: an LTX run neither blocks an LLM start nor counts as Studio work; it counts as a run on LTX.
    expect(await runner.studioActivity()).toBeNull();
    expect([runner.runsOn('ltx25'), runner.runsOn('qwen38')]).toEqual([1, 0]);

    comfy.run(id);
    comfy.succeed(id);
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob).toBeUndefined());
    const [made] = (await nodeOf())?.generations ?? [];
    expect(made).toMatchObject({
      id: `ltx-${id}`,
      status: 'ok',
      inputsHash: expect.any(String),
      request: { kind: 'video', target: 'ltx', params: { engine: 'ltx25', prompt: 'A fox in the snow.', width: 1280, height: 704, frames: 121, steps: 8, cfg: 1, seed: 42, negative: '' } },
      assets: [{ type: 'video', path: expect.stringMatching(/^@media\/ltx-[0-9a-f]{12}\.mp4$/) }],
    });
    expect(await readdir(mediaDir)).toEqual([made?.assets[0]?.type === 'video' ? made.assets[0].path.slice('@media/'.length) : '']);
    expect(runner.runsOn('ltx25')).toBe(0);
  });

  it('refuses inputs it cannot use and a stopped engine, and records nothing', async () => {
    await seed([pictureNode('p'), ltxNode({}, { looks: [{ id: 'r', strength: 1 }] })], [edge('p', 'v', 'first')]);
    expect(await runnerOf().run(flowId, 'v')).toEqual({
      status: 400,
      body: {
        error: 'LTX-2.5 cannot use the first frame yet: disconnect it or choose a Studio engine; LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
      },
    });
    await seed([ltxNode()]);
    comfy.state.up = false;
    expect(await runnerOf().run(flowId, 'v')).toEqual({ status: 503, body: { error: 'LTX-2.5 is not running' } });
    expect(await nodeOf()).toMatchObject({ generations: [] });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it("records ComfyUI's refusal and a failed run in its words", async () => {
    await seed([ltxNode({}, { prompt: 'refuse me' })]);
    expect(await runnerOf().run(flowId, 'v')).toMatchObject({ status: 400, body: { error: expect.stringContaining('KSampler: Value not in list') } });
    expect((await nodeOf())?.generations).toMatchObject([{ status: 'error', error: expect.stringContaining('Prompt outputs failed validation') }]);

    await seed([ltxNode()]);
    await runnerOf().run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    comfy.fail(id, 'Allocation on device');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'error', error: 'KSampler failed: Allocation on device' }]));
  });

  it('cancels a queued run by taking it out and a running one by interrupting it, both recorded as cancelled', async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    expect(await runner.cancel(flowId, 'v')).toMatchObject({ status: 202 });
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]));
    expect(comfy.queued()).toEqual([]);

    await runner.run(flowId, 'v');
    comfy.run(await promptId());
    await runner.cancel(flowId, 'v');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }, { status: 'cancelled' }]));
    expect(comfy.calls.filter((call) => call.path === '/interrupt')).toHaveLength(1);
  });

  it("cancels its runs for a stop of the engine, which may cut ComfyUI off before it answers", async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    comfy.run(await promptId());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    runner.cancelRunsOn('ltx25');
    comfy.state.up = false;
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]));
  });

  it('follows the run again after a restart of our server, and says so when ComfyUI was restarted', async () => {
    await runnerOf().run(flowId, 'v');
    stopped.abort();
    stopped = new AbortController();
    const id = await promptId();
    comfy.run(id);
    comfy.succeed(id);
    await runnerOf().reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'ok' }]));

    await runnerOf().run(flowId, 'v');
    stopped.abort();
    stopped = new AbortController();
    comfy.restart();
    await runnerOf().reattach();
    await vi.waitFor(async () =>
      expect((await nodeOf())?.generations.at(-1)).toMatchObject({ status: 'error', error: 'LTX-2.5 has no record of this run: it was probably stopped or restarted' }),
    );
  });

  it('gives a Studio engine to Studio, and cancels the run of a node a save removed', async () => {
    const asked: string[] = [];
    const counting = new Proxy({} as StudioClient, { get: (_, name) => () => (asked.push(String(name)), Promise.resolve(name === 'capabilities' ? caps : [])) });
    await seed([ltxNode({ quality: 'fh8' })]);
    await runnerOf({ studio: counting }).run(flowId, 'v');
    expect(asked[0]).toBe('capabilities');
    expect(comfy.calls.filter((call) => call.path === '/prompt')).toEqual([]);

    await seed([ltxNode()]);
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    const gone = await nodeOf();
    await runner.release(gone ? [gone] : []);
    expect(comfy.queued()).toEqual([]);
  });
});
