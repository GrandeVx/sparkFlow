import type { Flow, FlowNode, StudioRequest } from '@spark-flow/core';
import { characterNode, edge, flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { JobState, StudioClient } from '../studio-client';
import { createRunner } from './runner';

type FakeJob = JobState & { title: string; request: StudioRequest };
const output: Record<string, string> = { scout: 'png', edit: 'png', video: 'mp4', voice: 'wav', music: 'wav', export: 'mp4' };

// A Studio whose jobs finish at their first poll: done, or failed for a node named "bad". A node whose name is in
// `held` stays running until it is let go. Nothing here reaches the real Studio.
function fakeStudio() {
  let jobs = new Map<string, FakeJob>();
  let held = new Set<string>();
  const put = (job: FakeJob) => (jobs = new Map([...jobs, [job.id, job]]));
  const nameOf = (title: string) => title.split(' · ')[0] ?? '';
  const client: StudioClient = {
    capabilities: async () => (await import('@spark-flow/core/fixtures')).caps,
    submit: async (request, title) => {
      const id = `job-${jobs.size + 1}`;
      put({ id, title, request, status: 'queued', outputs: [], error: null });
      return { ok: true, id };
    },
    jobs: async () => [...jobs.values()].map(({ id, title, status }) => ({ id, title, status })),
    releaseMemory: async () => ({ ok: true }),
    compose: async (body) => ({ ok: true, prompt: `composed for ${body.references}: ${String(body.fields['scene'])}` }),
    job: async (id) => {
      const job = jobs.get(id);
      if (job === undefined || job.status !== 'queued' || held.has(nameOf(job.title))) return job ?? null;
      const ended: FakeJob =
        nameOf(job.title) === 'bad'
          ? { ...job, status: 'failed', error: 'out of memory' }
          : { ...job, status: 'done', outputs: [`out/${id}.${output[job.request.kind] ?? 'bin'}`] };
      put(ended);
      return ended;
    },
    cancel: async (id) => {
      const job = jobs.get(id);
      if (job === undefined) return { ok: false, status: 404, error: 'no such job' };
      put({ ...job, status: 'cancelled' });
      return { ok: true };
    },
    upload: async (_file, name) => `uploads/${name}`,
    file: async () => ({ type: 'image/png', data: new ArrayBuffer(0) }),
    probe: async () => ({ width: 864, height: 480, duration: 5, sound: true }),
  };
  return {
    client,
    hold: (name: string) => (held = new Set([...held, name])),
    release: () => (held = new Set()),
    // What was submitted, by node name, in order.
    sent: () => [...jobs.values()].map((job) => ({ node: nameOf(job.title), ...job })),
  };
}

let store: FlowStore;
let dataDir = '';
let studio: ReturnType<typeof fakeStudio>;
let flowId = '';
let stopped = new AbortController();

const runnerOf = (signal = stopped.signal) =>
  createRunner({ store: createFlowStore(dataDir), studio: studio.client, pollMs: 1, lookupForMs: 20, signal, mix: async (exported) => `@media/mix-of-${exported.slice(4, -4)}.mp4` });
const flowNow = async () => {
  const flow = await store.get(flowId);
  if (flow === null) throw new Error('no flow');
  return flow;
};
const nodeOf = async (id: string): Promise<FlowNode | undefined> => (await flowNow()).nodes.find((n) => n.id === id);
const states = async () => (await flowNow()).chain?.steps.map((step) => `${step.node}:${step.state}`);
const ended = async () => vi.waitFor(async () => expect((await flowNow()).chain?.status).not.toBe('running'), { timeout: 3000 });

async function seed(nodes: FlowNode[], edges: Flow['edges'] = []): Promise<void> {
  flowId = (await store.create('Test')).id;
  await store.update(flowId, () => makeFlow(nodes, edges, flowId));
}

// Text t -> Image a -> Video b (first frame) -> Video d (reference video). `a` starts with an old take selected.
const line = () =>
  seed(
    [
      node('t', 'text', { prompt: 'a fox' }),
      node('a', 'image', { selected: 'old', generations: [okGeneration('old', [{ type: 'image', path: 'old.png' }])] }),
      node('b', 'video', { prompt: 'it runs' }),
      node('d', 'video', { prompt: 'the same' }),
      node('x', 'image', { prompt: 'unrelated' }),
    ],
    [edge('t', 'a', 'prompt'), edge('a', 'b', 'first'), edge('b', 'd', 'refVideos')],
  );

beforeEach(async () => {
  stopped = new AbortController();
  dataDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-chain-'));
  store = createFlowStore(dataDir);
  studio = fakeStudio();
  await line();
});
afterEach(() => stopped.abort());

describe('run from here', () => {
  it('fails a Studio step while an LLM loads, and counts as our work in Studio while it runs', async () => {
    let loading: string | null = null;
    const runner = createRunner({ store, studio: studio.client, pollMs: 1, lookupForMs: 20, signal: stopped.signal, studioBlocked: async () => loading });
    studio.hold('a');
    await runner.runFrom(flowId, 't');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.pendingJob).toBeDefined());
    expect(await runner.studioActivity()).toBe('The flow "Test" has a run in Studio');
    loading = 'Qwen3.8 is loading into memory';
    studio.release();
    await ended();
    expect(studio.sent().map((job) => job.node)).toEqual(['a']);
    expect((await flowNow()).chain?.status).not.toBe('done');
    expect(JSON.stringify((await flowNow()).chain)).toContain('Qwen3.8 is loading into memory');
    expect(await runner.studioActivity()).toBeNull();
  });

  it('passes a Character node and runs what it feeds; a single run of it is refused before Studio', async () => {
    await seed(
      [characterNode('m', 'Mara', ['faces/m.png']), node('v', 'video', { prompt: '{{edge:m-v-refs}} waves' })],
      [edge('m', 'v', 'refs')],
    );
    const runner = runnerOf();
    expect(await runner.run(flowId, 'm')).toMatchObject({ status: 400 });
    expect(await runner.runFrom(flowId, 'm')).toMatchObject({ status: 202, body: { nodes: ['m', 'v'] } });
    await ended();
    expect(await states()).toEqual(['m:passed', 'v:done']);
    expect(studio.sent().map((job) => job.node)).toEqual(['v']);
  });

  it('passes a text node, then runs each node downstream in order on the fresh output of its upstream', async () => {
    expect(await runnerOf().runFrom(flowId, 't')).toEqual({ status: 202, body: { chain: expect.any(String), nodes: ['t', 'a', 'b', 'd'] } });
    await ended();
    expect((await flowNow()).chain).toMatchObject({ from: 't', status: 'done', endedAt: expect.any(String) });
    expect(await states()).toEqual(['t:passed', 'a:done', 'b:done', 'd:done']);
    const sent = studio.sent();
    expect(sent.map((job) => job.node)).toEqual(['a', 'b', 'd']);
    // b started from a's new picture, not the old one that was selected; d from b's new clip.
    expect(sent[1]?.request.params['image']).toBe('out/job-1.png');
    expect(sent[2]?.request.params['reference_videos']).toEqual(['out/job-2.mp4']);
    // Each step's new take is selected, replacing the one chosen before.
    expect((await nodeOf('a'))?.selected).toBe('job-1');
    expect((await nodeOf('d'))?.selected).toBe('job-3');
  });

  it("runs a Composition node on its clip's and its song's fresh takes, and mixes the song in", async () => {
    await seed(
      [node('v', 'video', { prompt: 'runs' }), node('m', 'music', { prompt: 'calm piano' }), node('c', 'composition')],
      [edge('v', 'c', 'clips'), edge('m', 'c', 'soundtrack')],
    );
    expect(await runnerOf().runFrom(flowId, 'v')).toMatchObject({ status: 202, body: { nodes: ['v', 'c'] } });
    await ended();
    // The song has no take yet: the composition is refused with the reason, before anything reaches Studio.
    expect(await states()).toEqual(['v:done', 'c:failed']);
    await runnerOf().runFrom(flowId, 'm');
    await ended();
    expect(await states()).toEqual(['m:done', 'c:done']);
    const exported = studio.sent().at(-1);
    expect(exported?.request).toEqual({
      kind: 'export',
      params: { clips: [{ path: 'out/job-1.mp4', in: 0, out: 5, duration: 5 }], width: 1920, height: 1080 },
      mix: { clips: { db: 0, mute: false }, tracks: [{ path: 'out/job-2.wav', start: 0, in: 0, out: 5, db: -10, fadeIn: 0, fadeOut: 0, duck: true }], duckDb: 12 },
    });
    expect((await nodeOf('c'))?.selected).toBe(exported?.id);
    expect((await nodeOf('c'))?.generations.at(-1)?.assets).toEqual([{ type: 'video', path: '@media/mix-of-job-3.mp4' }]);
  });

  it('runs each node of a diamond once, after both of its upstream nodes', async () => {
    await seed(
      [node('a', 'image', { prompt: 'a fox' }), node('b', 'video', { prompt: 'runs' }), node('c', 'image', { prompt: 'in snow' }), node('d', 'video', { prompt: 'both' })],
      [edge('a', 'b', 'first'), edge('a', 'c', 'images'), edge('b', 'd', 'refVideos'), edge('c', 'd', 'refs')],
    );
    await runnerOf().runFrom(flowId, 'a');
    await ended();
    expect(await states()).toEqual(['a:done', 'b:done', 'c:done', 'd:done']);
    const sent = studio.sent();
    expect(sent.map((job) => job.node)).toEqual(['a', 'b', 'c', 'd']);
    expect(sent[3]?.request.params).toMatchObject({ references: ['out/job-3.png'], reference_videos: ['out/job-2.mp4'] });
  });

  it('stops at the first failure and marks the rest skipped', async () => {
    const chosen = okGeneration('chosen', [{ type: 'video', path: 'chosen.mp4' }]);
    await store.update(flowId, (f) => ({
      ...f,
      nodes: f.nodes.map((n) => (n.id === 'b' ? { ...n, name: 'bad', selected: 'chosen', generations: [chosen] } : n)),
    }));
    await runnerOf().runFrom(flowId, 'a');
    await ended();
    expect((await flowNow()).chain).toMatchObject({
      status: 'failed',
      steps: [{ node: 'a', state: 'done' }, { node: 'b', state: 'failed', error: 'out of memory' }, { node: 'd', state: 'skipped' }],
    });
    expect(studio.sent()).toHaveLength(2);
    // The failed step keeps the take the user chose.
    expect((await nodeOf('b'))?.selected).toBe('chosen');
  });

  it('skips a step whose node was deleted meanwhile, and runs the rest', async () => {
    await seed(
      [node('a', 'image', { prompt: 'a fox' }), node('b', 'video', { prompt: 'runs' }), node('c', 'image', { prompt: 'snow' })],
      [edge('a', 'b', 'first'), edge('a', 'c', 'images')],
    );
    studio.hold('a');
    await runnerOf().runFrom(flowId, 'a');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.pendingJob).toBeDefined());
    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.filter((n) => n.id !== 'b'), edges: f.edges.filter((e) => e.to.node !== 'b') }));
    studio.release();
    await ended();
    expect((await flowNow()).chain).toMatchObject({
      status: 'done',
      steps: [{ node: 'a', state: 'done' }, { node: 'b', state: 'skipped', error: 'The node was deleted' }, { node: 'c', state: 'done' }],
    });
  });

  it('refuses a plan it cannot order, as a 400', async () => {
    const stored = await flowNow();
    const looped = { ...stored, edges: [...stored.edges, edge('d', 'b', 'refs')] };
    const runner = createRunner({ store: { ...store, get: async () => looped }, studio: studio.client, pollMs: 1, signal: stopped.signal });
    expect(await runner.runFrom(flowId, 'a')).toEqual({
      status: 400,
      body: { error: 'The nodes downstream form a loop, so they cannot be run in order' },
    });
  });

  it('refuses a single run whose claim comes after a chain took the node, so Studio gets it once', async () => {
    let reached = () => undefined as void;
    const atGate = new Promise<void>((resolve) => (reached = resolve));
    let open = () => undefined as void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let gated = true;
    const slow = {
      ...studio.client,
      capabilities: async () => {
        if (gated) {
          gated = false;
          reached();
          await gate;
        }
        return studio.client.capabilities();
      },
    };
    const runner = createRunner({ store: createFlowStore(dataDir), studio: slow, pollMs: 1, lookupForMs: 20, signal: stopped.signal });
    // The single run of b passed its first look and waits on Studio; the chain from a then takes b.
    const single = runner.run(flowId, 'b');
    await atGate;
    expect(await runner.runFrom(flowId, 'a')).toMatchObject({ status: 202 });
    open();
    expect(await single).toMatchObject({ status: 409, body: { error: expect.stringContaining('Run from here') } });
    await ended();
    expect(studio.sent().map((job) => job.node)).toEqual(['a', 'b', 'd']);
  });

  it('stops when a node cannot start, with its reason', async () => {
    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'd' ? { ...n, prompt: '' } : n)) }));
    await runnerOf().runFrom(flowId, 'a');
    await ended();
    expect((await flowNow()).chain?.steps.at(-1)).toEqual({ node: 'd', state: 'failed', at: expect.any(String), error: 'Write a prompt or connect a Text node' });
  });

  it('refuses a single run, a cancel of one node alone and a second chain while one runs; cancelling any of its nodes cancels it', async () => {
    studio.hold('a');
    const runner = runnerOf();
    await runner.runFrom(flowId, 't');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.pendingJob).toBeDefined());
    expect(await runner.run(flowId, 'b')).toMatchObject({ status: 409, body: { error: expect.stringContaining('Run from here') } });
    expect(await runner.runFrom(flowId, 'b')).toMatchObject({ status: 409 });
    // Not part of it: runs.
    expect(await runner.run(flowId, 'x')).toMatchObject({ status: 202 });

    expect(await runner.cancel(flowId, 'd')).toMatchObject({ status: 202, body: { nodes: ['t', 'a', 'b', 'd'] } });
    await vi.waitFor(async () => expect((await nodeOf('a'))?.generations.at(-1)?.status).toBe('cancelled'));
    expect((await flowNow()).chain?.status).toBe('cancelled');
    expect(await states()).toEqual(['t:passed', 'a:cancelled', 'b:skipped', 'd:skipped']);
    expect(studio.sent().map((job) => [job.node, job.status])).toEqual([['a', 'cancelled'], ['x', 'done']]);
  });

  it('resumes after a restart of our server, without running a node twice', async () => {
    studio.hold('b');
    const dying = new AbortController();
    await runnerOf(dying.signal).runFrom(flowId, 'a');
    await vi.waitFor(async () => expect((await nodeOf('b'))?.pendingJob).toBeDefined());
    dying.abort();
    studio.release();

    await runnerOf().reattach();
    await ended();
    expect(await states()).toEqual(['a:done', 'b:done', 'd:done']);
    expect(studio.sent().map((job) => job.node)).toEqual(['a', 'b', 'd']);
  });

  it('adopts, after a restart, a step whose job Studio lists only late, rather than submit it again', async () => {
    const dying = new AbortController();
    const submit = studio.client.submit;
    // Studio queues the job 50 ms after the post, whose answer is lost with our process.
    const late = { ...studio.client, submit: (...args: Parameters<typeof submit>) => (setTimeout(() => void submit(...args), 50), new Promise<never>(() => undefined)) };
    void createRunner({ store, studio: late, pollMs: 1, signal: dying.signal }).runFrom(flowId, 'a');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.submitting).toBeDefined());
    dying.abort();

    await createRunner({ store: createFlowStore(dataDir), studio: studio.client, pollMs: 1, lookupForMs: 1000, signal: stopped.signal }).reattach();
    await ended();
    expect(await states()).toEqual(['a:done', 'b:done', 'd:done']);
    expect(studio.sent().map((job) => job.node)).toEqual(['a', 'b', 'd']);
  });

  it('keeps a chain cancelled while its step was submitting cancelled across a restart', async () => {
    // A job that renders for a while, as a real one does.
    studio.hold('a');
    const dying = new AbortController();
    const submit = studio.client.submit;
    const lost = { ...studio.client, submit: async (...args: Parameters<typeof submit>) => (await submit(...args), new Promise<never>(() => undefined)) };
    const first = createRunner({ store, studio: lost, pollMs: 1, signal: dying.signal });
    void first.runFrom(flowId, 'a');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.submitting).toBeDefined());
    expect(await first.cancel(flowId, 'a')).toMatchObject({ status: 202 });
    dying.abort();

    await runnerOf().reattach();
    await vi.waitFor(() => expect(studio.sent()[0]?.status).toBe('cancelled'));
    await vi.waitFor(async () => expect((await nodeOf('a'))?.generations.at(-1)?.status).toBe('cancelled'));
    expect((await flowNow()).chain?.status).toBe('cancelled');
    expect(studio.sent()).toHaveLength(1);
  });

  it('runs a step again after a restart when its submit never reached Studio', async () => {
    const dying = new AbortController();
    const never = () => new Promise<never>(() => undefined);
    void createRunner({ store, studio: { ...studio.client, submit: never }, pollMs: 1, signal: dying.signal }).runFrom(flowId, 'a');
    await vi.waitFor(async () => expect((await nodeOf('a'))?.submitting).toBeDefined());
    dying.abort();

    await runnerOf().reattach();
    await ended();
    expect(await states()).toEqual(['a:done', 'b:done', 'd:done']);
    expect(studio.sent().map((job) => job.node)).toEqual(['a', 'b', 'd']);
  });
});
