import type { Flow, FlowNode, StudioRequest } from '@spark-flow/core';
import { edge, flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { JobState, StudioClient } from '../studio-client';
import { createRunner } from './runner';

type FakeJob = JobState & { title: string; request: StudioRequest };
const output: Record<string, string> = { scout: 'png', edit: 'png', video: 'mp4', voice: 'wav' };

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
    jobs: async () => [...jobs.values()].map(({ id, title }) => ({ id, title })),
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
    file: async () => ({ type: 'image/png', data: new ArrayBuffer(0) }),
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
  createRunner({ store: createFlowStore(dataDir), studio: studio.client, pollMs: 1, secondLookupMs: 5, signal });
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
    expect((await nodeOf('a'))?.selected).toBeUndefined();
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
    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => (n.id === 'b' ? { ...n, name: 'bad' } : n)) }));
    await runnerOf().runFrom(flowId, 'a');
    await ended();
    expect((await flowNow()).chain).toMatchObject({
      status: 'failed',
      steps: [{ node: 'a', state: 'done' }, { node: 'b', state: 'failed', error: 'out of memory' }, { node: 'd', state: 'skipped' }],
    });
    expect(studio.sent()).toHaveLength(2);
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
