import type { Flow, FlowNode, Mix, StudioRequest } from '@spark-flow/core';
import { caps, characterNode, edge, flow as makeFlow, node, pictureNode } from '@spark-flow/core/fixtures';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { JobState, StudioClient } from '../studio-client';
import type { Mixer } from './mix';
import { createRunner } from './runner';

type FakeJob = JobState & { title: string };

// A Studio that keeps jobs in a map, like the real one keeps them in memory. Nothing here reaches the real one.
function fakeStudio() {
  let jobs = new Map<string, FakeJob>();
  const sent: StudioRequest[] = [];
  const put = (job: FakeJob) => (jobs = new Map([...jobs, [job.id, job]]));
  const client: StudioClient = {
    capabilities: async () => caps,
    submit: async (request, title) => {
      if (request.params['prompt'] === 'refuse me') return { ok: false, status: 429, error: 'the queue is full' };
      sent.push(request);
      const id = `job-${sent.length}`;
      put({ id, title, status: 'queued', outputs: [], error: null });
      return { ok: true, id };
    },
    jobs: async () => [...jobs.values()].map(({ id, title, status }) => ({ id, title, status })),
    releaseMemory: async () => ({ ok: true }),
    compose: async (body) => ({ ok: true, prompt: `composed for ${body.references}: ${String(body.fields['scene'])}` }),
    job: async (id) => jobs.get(id) ?? null,
    cancel: async (id) => {
      const job = jobs.get(id);
      if (job === undefined) return { ok: false, status: 404, error: 'no such job' };
      put({ ...job, status: 'cancelled' });
      return { ok: true };
    },
    file: async (path) => ({ type: 'image/png', data: new TextEncoder().encode(`png:${path}`).buffer }),
    upload: async (_file, name) => `uploads/${name}`,
    // A clip named "silent" has no sound; one named "broken" is not media.
    // Studio cannot read our own files where they are: only their copies.
    probe: async (path) => {
      if (path.includes('broken') || path.startsWith('@media/')) throw new Error('the file is not readable media');
      return { width: 864, height: 480, duration: 5.2, sound: !path.includes('silent') };
    },
  };
  const set = (id: string, change: Partial<FakeJob>) => {
    const job = jobs.get(id);
    if (job === undefined) throw new Error(`no job ${id}`);
    put({ ...job, ...change });
  };
  return { client, sent, set, status: (id: string) => jobs.get(id)?.status, titles: () => [...jobs.values()].map((j) => j.title), restart: () => (jobs = new Map()) };
}

const never = () => new Promise<never>(() => undefined);
let dataDir = '';
let store: FlowStore;
let studio: ReturnType<typeof fakeStudio>;
let flowId = '';
let tokens = 0;
// Ends every job follower a test started, so none keeps polling into the next test.
let stopped = new AbortController();

const runnerOf = (overrides: Partial<Parameters<typeof createRunner>[0]> = {}) =>
  createRunner({ store, studio: studio.client, pollMs: 1, seed: () => 42, token: () => `tok${++tokens}`, signal: stopped.signal, lookupForMs: 20, ...overrides });
const nodeOf = async (id = 'i'): Promise<FlowNode | undefined> => (await store.get(flowId))?.nodes.find((n) => n.id === id);
const done = (id: string, outputs = [`scouts/${id}/scout_s42.png`]) => studio.set(id, { status: 'done', outputs });
// Neither running nor being submitted.
const expectIdle = (one: FlowNode | undefined) => {
  expect(one?.pendingJob).toBeUndefined();
  expect(one?.submitting).toBeUndefined();
};
const scout = { kind: 'scout', params: { prompt: 'a fox', count: 1, width: 1344, height: 768, image_model: 'qwen', seed: 42, preview: true } };

// Stores `nodes` and `edges` as a flow with a server-made id.
async function seed(nodes: FlowNode[], edges: Flow['edges'] = []): Promise<void> {
  const created = await store.create('Test');
  flowId = created.id;
  await store.update(flowId, () => makeFlow(nodes, edges, flowId));
}

afterEach(() => stopped.abort());

beforeEach(async () => {
  stopped = new AbortController();
  dataDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-runner-'));
  store = createFlowStore(dataDir);
  studio = fakeStudio();
  tokens = 0;
  await seed([node('i', 'image', { prompt: 'a fox' })]);
});

describe('runner: a run', () => {
  it('submits nothing to Studio while an LLM loads, and says which', async () => {
    const loading = 'Qwen3.8 is loading into memory, so Studio cannot run now';
    const runner = runnerOf({ studioBlocked: async () => loading });
    expect(await runner.run(flowId, 'i')).toEqual({ status: 409, body: { error: loading } });
    expect(studio.sent).toEqual([]);
    expectIdle(await nodeOf());
  });

  it('checks again once its marker is written: blocked meanwhile, it clears the marker and sends nothing', async () => {
    const loaded = 'LTX-2.5 is loaded, so Studio cannot run now: stop it on a Video node to free the memory';
    const seen: (string | undefined)[] = [];
    const runner = runnerOf({ studioBlocked: async () => (seen.push((await nodeOf())?.submitting?.token), seen.length === 1 ? null : loaded) });
    expect(await runner.run(flowId, 'i')).toEqual({ status: 409, body: { error: loaded } });
    expect(seen).toEqual([undefined, 'tok1']);
    expect(studio.sent).toEqual([]);
    expectIdle(await nodeOf());
  });

  it('asks Studio to write no prompt while it must not be given work', async () => {
    const mara = characterNode('m', 'Mara', ['faces/m.png']);
    await seed([mara, node('v', 'video', { prompt: '{{edge:m-v-refs}} waves', params: { seed: 1 } })], [edge('m', 'v', 'refs')]);
    let composed = 0;
    const counting = { ...studio.client, compose: async () => ((composed += 1), { ok: true as const, prompt: 'x' }) };
    expect(await runnerOf({ studio: counting, studioBlocked: async () => 'LTX-2.5 is loaded' }).run(flowId, 'v')).toEqual({ status: 409, body: { error: 'LTX-2.5 is loaded' } });
    expect(composed).toBe(0);
  });

  it('tells what of ours is in Studio: a pending job or a submit', async () => {
    const runner = runnerOf();
    expect(await runner.studioActivity()).toBeNull();
    await runner.run(flowId, 'i');
    expect(await runner.studioActivity()).toBe('The flow "Test" has a run in Studio');
    done('job-1');
    await vi.waitFor(async () => expect(await runner.studioActivity()).toBeNull());
    await store.update(flowId, (flow) => ({
      ...flow,
      nodes: flow.nodes.map((one) => ({ ...one, submitting: { token: 't', title: 'i · sf-t', request: scout, at: new Date().toISOString() } })),
    }));
    expect(await runner.studioActivity()).toBe('The flow "Test" has a run in Studio');
  });

  it('marks the node, titles the job with a token, then records pendingJob and the generation', async () => {
    const seen: (FlowNode | undefined)[] = [];
    const submit = studio.client.submit;
    const runner = runnerOf({ studio: { ...studio.client, submit: async (...args) => (seen.push(await nodeOf()), submit(...args)) } });
    expect(await runner.run(flowId, 'i')).toEqual({ status: 202, body: { job: 'job-1' } });
    expect(seen[0]?.submitting).toMatchObject({ token: 'tok1', title: 'i · sf-tok1', request: scout });
    expect(studio.titles()).toEqual(['i · sf-tok1']);
    expect(await nodeOf()).toMatchObject({ pendingJob: { jobId: 'job-1', request: scout } });
    expect((await nodeOf())?.submitting).toBeUndefined();
    expect((await store.get(flowId))?.studioVersion).toBe('4.4.1');

    // Studio's own moments time the run: 2 s waiting, 21.5 s rendering.
    studio.set('job-1', { created: 1_800_000_000, started: 1_800_000_002, finished: 1_800_000_023.5 });
    done('job-1');
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob).toBeUndefined());
    expect((await nodeOf())?.generations).toEqual([
      {
        id: 'job-1', createdAt: expect.any(String), inputsHash: expect.any(String), status: 'ok', request: scout, assets: [{ type: 'image', path: 'scouts/job-1/scout_s42.png' }],
        timing: { queuedAt: expect.any(String), startedAt: '2027-01-15T08:00:02.000Z', finishedAt: expect.any(String), waitMs: 2000, runMs: 21_500 },
        facts: { kind: 'scout', engine: 'qwen', width: 1344, height: 768, count: 1 },
      },
    ]);
  });

  it('resolves upstream outputs and honours a seed written as digits', async () => {
    await seed(
      [pictureNode('p'), node('t', 'text', { prompt: 'slow push in' }), node('v', 'video', { params: { seed: '17' } })],
      [edge('p', 'v', 'first'), edge('t', 'v', 'prompt')],
    );
    expect(await runnerOf().run(flowId, 'v')).toMatchObject({ status: 202 });
    expect(studio.sent[0]).toEqual({
      kind: 'video',
      params: { prompt: 'slow push in', preset: 'custom', width: 1376, height: 768, quality: 'fh8', seconds: 5, seed: 17, preview: true, image: 'scouts/p.png' },
    });
  });

  it("sends the prompt Studio composes for a character's pictures, in their declared order", async () => {
    const mara = characterNode('m', 'Mara', ['faces/m.png', 'fronts/m.png']);
    await seed([mara, node('v', 'video', { prompt: '{{edge:m-v-refs}} waves', params: { seed: 1 } })], [edge('m', 'v', 'refs')]);
    expect(await runnerOf().run(flowId, 'v')).toMatchObject({ status: 202 });
    expect(studio.sent[0]?.params).toMatchObject({ prompt: 'composed for 1: <Subject 1> waves', references: ['faces/m.png', 'fronts/m.png'] });
  });

  it('refuses the run and records nothing when Studio does not compose the prompt: 502 unreachable, 400 refused', async () => {
    const mara = characterNode('m', 'Mara', ['faces/m.png']);
    await seed([mara, node('v', 'video', { prompt: '{{edge:m-v-refs}} waves', params: { seed: 1 } })], [edge('m', 'v', 'refs')]);
    const down = { ...studio.client, compose: () => Promise.reject(new TypeError('fetch failed')) };
    expect(await runnerOf({ studio: down }).run(flowId, 'v')).toMatchObject({ status: 502 });
    const refusing = { ...studio.client, compose: async () => ({ ok: false as const, status: 400, error: 'fields is an object' }) };
    expect(await runnerOf({ studio: refusing }).run(flowId, 'v')).toMatchObject({ status: 400, body: { error: expect.stringContaining('fields is an object') } });
    expect(studio.sent).toEqual([]);
    const after = await nodeOf('v');
    expectIdle(after);
    expect(after?.generations).toEqual([]);
  });

  it("exports a Composition node's clips with the lengths Studio probed, in the node's order", async () => {
    const clip = (id: string, file: string) => node(id, 'upload', { name: `Clip ${id}`, asset: { type: 'video', path: `uploads/${file}.mp4` } });
    await seed([clip('a', 'a'), clip('b', 'b'), node('c', 'composition', { params: { order: 'b,a', 'out:b': 2 } })], [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')]);
    expect(await runnerOf().run(flowId, 'c')).toMatchObject({ status: 202 });
    expect(studio.sent[0]).toEqual({
      kind: 'export',
      params: {
        clips: [
          { path: 'uploads/b.mp4', in: 0, out: 2, duration: 5.2 },
          { path: 'uploads/a.mp4', in: 0, out: 5.2, duration: 5.2 },
        ],
        width: 1920,
        height: 1080,
      },
    });
  });

  it('refuses, before submitting, a clip without sound and one Studio cannot read', async () => {
    const clip = (id: string, file: string) => node(id, 'upload', { name: `Clip ${id}`, asset: { type: 'video', path: `uploads/${file}.mp4` } });
    await seed([clip('a', 'silent'), clip('b', 'broken'), node('c', 'composition')], [edge('a', 'c', 'clips'), edge('b', 'c', 'clips')]);
    expect(await runnerOf().run(flowId, 'c')).toEqual({
      status: 400,
      body: { error: "Clip a's clip has no sound, and Studio's export needs clips with sound; Studio could not read Clip b's clip: the file is not readable media" },
    });
    expect(studio.sent).toEqual([]);
    expectIdle(await nodeOf('c'));
  });

  it('refuses to run with an upstream that has nothing yet, without calling Studio', async () => {
    await seed([node('p', 'image'), node('v', 'video', { prompt: 'x' })], [edge('p', 'v', 'first')]);
    expect(await runnerOf().run(flowId, 'v')).toEqual({
      status: 400,
      body: { error: 'p has no generation yet', problems: [{ port: 'first', node: 'p', reason: 'p has no generation yet' }] },
    });
    expect(studio.sent).toEqual([]);
  });

  it('records a failed job, and a job Studio refused (as our 400), as errors', async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'i');
    studio.set('job-1', { status: 'failed', error: 'out of memory' });
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect((await nodeOf())?.generations[0]).toMatchObject({ status: 'error', error: 'out of memory', assets: [] });

    await store.update(flowId, (f) => ({ ...f, nodes: f.nodes.map((n) => ({ ...n, prompt: 'refuse me' })) }));
    expect(await runner.run(flowId, 'i')).toEqual({ status: 400, body: { error: 'the queue is full' } });
    expect((await nodeOf())?.generations[1]).toMatchObject({ status: 'error', error: 'the queue is full', request: { kind: 'scout' } });
    expectIdle(await nodeOf());
  });

  it('submits once when one node is run twice at the same time, by one runner or two', async () => {
    const runner = runnerOf();
    const same = await Promise.all([runner.run(flowId, 'i'), runner.run(flowId, 'i')]);
    expect(same.map((r) => r.status).toSorted()).toEqual([202, 409]);
    done('job-1');
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob).toBeUndefined());

    let n = 0;
    const two = await Promise.all([runnerOf({ token: () => `a${n++}` }).run(flowId, 'i'), runnerOf({ token: () => `b${n++}` }).run(flowId, 'i')]);
    expect(two.map((r) => r.status).toSorted()).toEqual([202, 409]);
    expect(studio.sent).toHaveLength(2);
  });
});

describe('runner: cancel and re-attach', () => {
  it('cancels the Studio job, with a tracker even if none was running', async () => {
    expect(await runnerOf().cancel(flowId, 'i')).toMatchObject({ status: 409 });
    await runnerOf({ studio: { ...studio.client, job: never } }).run(flowId, 'i');
    // A fresh runner that never tracked the job.
    expect(await runnerOf().cancel(flowId, 'i')).toEqual({ status: 202, body: { job: 'job-1' } });
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('cancelled'));
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('re-attaches to a pending job after a restart of our server', async () => {
    await runnerOf({ studio: { ...studio.client, job: never } }).run(flowId, 'i');
    done('job-1');
    await createRunner({ store: createFlowStore(dataDir), studio: studio.client, pollMs: 1, signal: stopped.signal }).reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('ok'));
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('does not follow a job twice when re-attaching while it is tracked', async () => {
    let inFlight = 0;
    let most = 0;
    const counting: StudioClient = {
      ...studio.client,
      job: async (id) => {
        most = Math.max(most, ++inFlight);
        await sleep(2);
        inFlight -= 1;
        return studio.client.job(id);
      },
    };
    const runner = runnerOf({ studio: counting });
    await runner.run(flowId, 'i');
    await runner.reattach();
    await runner.reattach();
    await sleep(20);
    done('job-1');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect(most).toBe(1);
  });

  it('records an error when Studio no longer knows the job after its own restart', async () => {
    await runnerOf({ studio: { ...studio.client, job: never } }).run(flowId, 'i');
    studio.restart();
    await runnerOf().reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect((await nodeOf())?.generations[0]).toMatchObject({
      id: 'job-1',
      status: 'error',
      error: expect.stringContaining('Studio no longer knows job job-1'),
    });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('keeps polling while Studio is unreachable, logging once', async () => {
    let down = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const flaky: StudioClient = { ...studio.client, job: (id) => (down ? Promise.reject(new TypeError('fetch failed')) : studio.client.job(id)) };
    await runnerOf({ studio: flaky }).run(flowId, 'i');
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    await sleep(10);
    done('job-1');
    down = false;
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('ok'));
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('runner: no orphaned jobs', () => {
  it('cancels the job when writing pendingJob fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing: FlowStore = {
      ...store,
      update: (id, change) =>
        store.update(id, (f) => {
          const next = change(f);
          if (next.nodes.some((n) => n.pendingJob)) throw new Error('disk full');
          return next;
        }),
    };
    expect(await runnerOf({ store: failing }).run(flowId, 'i')).toMatchObject({ status: 500 });
    expect(studio.status('job-1')).toBe('cancelled');
    expectIdle(await nodeOf());
  });

  it('cancels the job when the node is removed while it is submitted', async () => {
    const submit = studio.client.submit;
    const removing: StudioClient = {
      ...studio.client,
      submit: async (...args) => {
        await store.update(flowId, (f) => ({ ...f, nodes: [] }));
        return submit(...args);
      },
    };
    expect(await runnerOf({ studio: removing }).run(flowId, 'i')).toMatchObject({ status: 404 });
    expect(studio.status('job-1')).toBe('cancelled');
  });

  it("adopts a job Studio queued when the submit's answer was lost", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const submit = studio.client.submit;
    const lost: StudioClient = {
      ...studio.client,
      submit: async (...args) => {
        await submit(...args);
        throw new DOMException('timed out', 'TimeoutError');
      },
    };
    expect(await runnerOf({ studio: lost }).run(flowId, 'i')).toMatchObject({ status: 502 });
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob?.jobId).toBe('job-1'));
    expect((await nodeOf())?.submitting).toBeUndefined();
    done('job-1');
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('ok'));
  });

  it('keeps looking for a lost submit while Studio may still be checking it, and adopts it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const submit = studio.client.submit;
    // Studio lists the job only after our first look.
    const slow: StudioClient = {
      ...studio.client,
      submit: async (...args) => {
        setTimeout(() => void submit(...args), 20);
        throw new DOMException('timed out', 'TimeoutError');
      },
    };
    expect(await runnerOf({ studio: slow, lookupForMs: 200 }).run(flowId, 'i')).toMatchObject({ status: 502 });
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob?.jobId).toBe('job-1'));
  });

  it('clears the marker and records nothing when the lost submit never reached Studio', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lost: StudioClient = { ...studio.client, submit: () => Promise.reject(new TypeError('fetch failed')) };
    expect(await runnerOf({ studio: lost }).run(flowId, 'i')).toMatchObject({ status: 502 });
    await vi.waitFor(async () => expect((await nodeOf())?.submitting).toBeUndefined());
    expectIdle(await nodeOf());
    expect((await nodeOf())?.generations).toEqual([]);
  });

  it('settles a marker left by a server that died mid-submit, on re-attach', async () => {
    const submit = studio.client.submit;
    // Died after Studio queued the job.
    void runnerOf({ studio: { ...studio.client, submit: async (...args) => (await submit(...args), never()) } }).run(flowId, 'i');
    await vi.waitFor(() => expect(studio.sent).toHaveLength(1));
    await runnerOf().reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob?.jobId).toBe('job-1'));

    // Died before the post reached Studio.
    await seed([node('i', 'image', { prompt: 'a fox' })]);
    void runnerOf({ studio: { ...studio.client, submit: never }, token: () => 'tok2' }).run(flowId, 'i');
    await vi.waitFor(async () => expect((await nodeOf())?.submitting?.token).toBe('tok2'));
    await runnerOf().reattach();
    await vi.waitFor(async () => expect((await nodeOf())?.submitting).toBeUndefined());
    expectIdle(await nodeOf());
    expect((await nodeOf())?.generations).toEqual([]);
    expect(studio.sent).toHaveLength(1);
  });

  it('cancels the jobs of nodes a save or a delete dropped, pending or still submitting', async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'i');
    const loaded = await store.get(flowId);
    if (loaded === null) throw new Error('no flow');
    const saved = await store.replace(flowId, { ...loaded, nodes: [] });
    if (!saved.ok) throw new Error('save failed');
    await runner.release(saved.dropped);
    expect(studio.status('job-1')).toBe('cancelled');

    // Dropped while still submitting: found by its title.
    await seed([node('i', 'image', { prompt: 'a fox' })]);
    const submit = studio.client.submit;
    void runnerOf({ studio: { ...studio.client, submit: async (...args) => (await submit(...args), never()) }, token: () => 'tok3' }).run(flowId, 'i');
    await vi.waitFor(() => expect(studio.sent).toHaveLength(2));
    const removed = await store.remove(flowId);
    expect(removed?.dropped.map((n) => n.submitting?.token)).toEqual(['tok3']);
    await runner.release(removed?.dropped ?? []);
    expect(studio.status('job-2')).toBe('cancelled');
  });
});

describe('runner: ending', () => {
  it('retries recording a result until the write succeeds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let failures = 2;
    const flaky: FlowStore = {
      ...store,
      update: (id, change) =>
        store.update(id, (f) => {
          const next = change(f);
          if (next.nodes.some((n) => n.generations.length > 0) && failures-- > 0) throw new Error('disk busy');
          return next;
        }),
    };
    await runnerOf({ store: flaky }).run(flowId, 'i');
    done('job-1');
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.status).toBe('ok'));
    expect(failures).toBe(-1);
  });

  it('gives up after the cap on a job stuck in an unknown status or a reply that never validates', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Studio's job is in the unknown status from its first poll, however slowly the machine runs the test.
    const submit = studio.client.submit;
    const paused: StudioClient = {
      ...studio.client,
      submit: async (...args) => {
        const answer = await submit(...args);
        if (answer.ok) studio.set(answer.id, { status: 'paused' });
        return answer;
      },
    };
    await runnerOf({ studio: paused, maxPendingMs: 30 }).run(flowId, 'i');
    await vi.waitFor(async () => expect((await nodeOf())?.generations[0]?.error).toMatch(/^No result from Studio/));
    expect(log.mock.calls.filter(([line]) => String(line).includes('status we do not know'))).toHaveLength(1);

    // Given up on, the job is cancelled in Studio too.
    expect(studio.status('job-1')).toBe('cancelled');

    const invalid: StudioClient = { ...studio.client, job: () => Promise.reject(new Error('reply failed validation')) };
    await runnerOf({ studio: invalid, maxPendingMs: 30, token: () => 'tok2' }).run(flowId, 'i');
    await vi.waitFor(async () => expect((await nodeOf())?.generations[1]?.error).toMatch(/^No result from Studio/));
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });
});

describe('runner: a Composition with audio tracks', () => {
  const clip = node('a', 'upload', { name: 'Clip a', asset: { type: 'video', path: 'uploads/a.mp4' } });
  const voice = node('s', 'upload', { name: 'Voice', asset: { type: 'audio', path: 'voice/s.wav' } });
  const mixed = { clips: { db: 0, mute: false }, tracks: [{ path: 'voice/s.wav', start: 0, in: 0, out: 5.2, db: 0, fadeIn: 0, fadeOut: 0, duck: false }], duckDb: 12 };
  // A mixer that holds each mix until it is let go, or stopped, and says what it was asked.
  function fakeMixer() {
    const asked: { exported: string; mix: Mix }[] = [];
    let finish: (result: string | Error) => void = () => undefined;
    const mix: Mixer = (exported, wanted, signal) =>
      new Promise((resolve, reject) => {
        asked.push({ exported, mix: wanted });
        finish = (result) => (result instanceof Error ? reject(result) : resolve(result));
        signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
      });
    return { mix, asked, finish: (result: string | Error) => finish(result) };
  }
  const exportDone = () => done('job-1', ['exports/job-1.mp4']);

  beforeEach(() => seed([clip, voice, node('c', 'composition')], [edge('a', 'c', 'clips'), edge('s', 'c', 'soundtrack')]));

  it('exports in Studio without the mix, then mixes, and records the mixed file; the node runs until both end', async () => {
    const mixer = fakeMixer();
    expect(await runnerOf({ mix: mixer.mix }).run(flowId, 'c')).toMatchObject({ status: 202 });
    expect(studio.sent[0]).toMatchObject({ kind: 'export', mix: mixed });
    exportDone();
    await vi.waitFor(() => expect(mixer.asked).toEqual([{ exported: 'exports/job-1.mp4', mix: mixed }]));
    expect((await nodeOf('c'))?.pendingJob).toMatchObject({ jobId: 'job-1', mixing: 'exports/job-1.mp4' });
    expect((await nodeOf('c'))?.generations).toEqual([]);
    mixer.finish('@media/mix-abc.mp4');
    await vi.waitFor(async () => expectIdle(await nodeOf('c')));
    expect((await nodeOf('c'))?.generations).toEqual([
      expect.objectContaining({ id: 'job-1', status: 'ok', assets: [{ type: 'video', path: '@media/mix-abc.mp4' }] }),
    ]);
  });

  it("records a failed mix as an error with the mixer's reason, and a cancelled one as cancelled", async () => {
    const mixer = fakeMixer();
    const runner = runnerOf({ mix: mixer.mix });
    await runner.run(flowId, 'c');
    exportDone();
    await vi.waitFor(() => expect(mixer.asked).toHaveLength(1));
    mixer.finish(new Error('The audio mix failed: Invalid data found when processing input'));
    await vi.waitFor(async () => expect((await nodeOf('c'))?.generations[0]).toMatchObject({ status: 'error', error: 'The audio mix failed: Invalid data found when processing input' }));

    await runner.run(flowId, 'c');
    done('job-2', ['exports/job-2.mp4']);
    await vi.waitFor(() => expect(mixer.asked).toHaveLength(2));
    expect(await runner.cancel(flowId, 'c')).toEqual({ status: 202, body: { job: 'job-2' } });
    await vi.waitFor(async () => expect((await nodeOf('c'))?.generations[1]?.status).toBe('cancelled'));
    expectIdle(await nodeOf('c'));
  });

  it('mixes again from the finished export, not exporting again, after a restart of our server during the mix', async () => {
    const first = fakeMixer();
    const before = new AbortController();
    await runnerOf({ mix: first.mix, signal: before.signal }).run(flowId, 'c');
    exportDone();
    await vi.waitFor(() => expect(first.asked).toHaveLength(1));
    // Our server stops: the mix is cut short and nothing is recorded.
    before.abort();
    await sleep(10);
    expect((await nodeOf('c'))?.pendingJob?.mixing).toBe('exports/job-1.mp4');
    // Studio forgets its jobs too: it is not asked again.
    studio.restart();
    const second = fakeMixer();
    await runnerOf({ mix: second.mix }).reattach();
    await vi.waitFor(() => expect(second.asked).toEqual([{ exported: 'exports/job-1.mp4', mix: mixed }]));
    second.finish('@media/mix-def.mp4');
    await vi.waitFor(async () => expect((await nodeOf('c'))?.generations[0]?.assets).toEqual([{ type: 'video', path: '@media/mix-def.mp4' }]));
    expect(studio.sent).toHaveLength(1);
  });

  it('sends Studio its own copy of a mixed file, and probes that copy', async () => {
    const mixedClip = node('m', 'upload', { name: 'Mixed', asset: { type: 'video', path: '@media/mix-abc.mp4' } });
    await seed([mixedClip, node('c', 'composition'), node('u', 'upscale')], [edge('m', 'c', 'clips'), edge('m', 'u', 'video')]);
    const toStudio = async (paths: readonly string[]) => new Map(paths.map((path) => [path, `uploads/copy-of-${path.slice(7)}`]));
    const runner = runnerOf({ toStudio });
    expect(await runner.run(flowId, 'c')).toMatchObject({ status: 202 });
    expect(studio.sent[0]?.params['clips']).toEqual([{ path: 'uploads/copy-of-mix-abc.mp4', in: 0, out: 5.2, duration: 5.2 }]);
    expect(await runner.run(flowId, 'u')).toMatchObject({ status: 202 });
    expect(studio.sent[1]?.params['video']).toBe('uploads/copy-of-mix-abc.mp4');
    // Without the copy, Studio is asked of our own path, and cannot read it.
    await seed([mixedClip, node('c', 'composition')], [edge('m', 'c', 'clips')]);
    expect(await runnerOf().run(flowId, 'c')).toMatchObject({ status: 400, body: { error: "Studio could not read Mixed's clip: the file is not readable media" } });
  });

  it('does not mix for a run cancelled after a restart, and removes a mix its node no longer waits for', async () => {
    const first = fakeMixer();
    const before = new AbortController();
    await runnerOf({ mix: first.mix, signal: before.signal }).run(flowId, 'c');
    exportDone();
    await vi.waitFor(() => expect(first.asked).toHaveLength(1));
    before.abort();
    await sleep(10);
    // Cancelled from a runner that is not mixing it: recorded as cancelled, and a runner re-attaching mixes nothing.
    expect(await runnerOf().cancel(flowId, 'c')).toEqual({ status: 202, body: { job: 'job-1' } });
    expect((await nodeOf('c'))?.generations[0]?.status).toBe('cancelled');
    const after = fakeMixer();
    const pending = { jobId: 'job-1', request: { kind: 'export', params: {}, mix: mixed }, submittedAt: new Date().toISOString(), mixing: 'exports/job-1.mp4' };
    const late = createRunner({ store, studio: studio.client, pollMs: 1, signal: stopped.signal, mix: after.mix });
    await late.reattach();
    await sleep(10);
    expect(after.asked).toEqual([]);

    // A mix that ends after its node moved on (here: its run settled elsewhere) is removed.
    const discarded: string[] = [];
    const third = fakeMixer();
    await store.update(flowId, (flow) => ({ ...flow, nodes: flow.nodes.map((one) => (one.id === 'c' ? { ...one, pendingJob: pending } : one)) }));
    await runnerOf({ mix: third.mix, discard: async (path) => void discarded.push(path) }).reattach();
    await vi.waitFor(() => expect(third.asked).toHaveLength(1));
    await store.update(flowId, (flow) => ({ ...flow, nodes: flow.nodes.map((one) => (one.id === 'c' ? { ...one, pendingJob: undefined } : one)) }));
    third.finish('@media/mix-late.mp4');
    await vi.waitFor(() => expect(discarded).toEqual(['@media/mix-late.mp4']));
    expect((await nodeOf('c'))?.generations).toHaveLength(1);
  });
});
