import type { Flow, FlowNode } from '@spark-flow/core';
import { caps, edge, flow as makeFlow, node, pictureNode } from '@spark-flow/core/fixtures';
import { mkdtemp, readdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comfyClient } from '../engines/comfy';
import { fakeComfy, ltxEngine } from '../engines/comfy.fake';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { StudioClient } from '../studio-client';
import { engineService } from '../engines/routes';
import { createServices } from '../services/service';
import { createRunner, type Runner } from './runner';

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
  createRunner({ store, studio, comfy: comfyClient([ltxEngine], comfy.fetchFn, mediaDir), pollMs: 1, seed: () => 42, signal: stopped.signal, ltxLookupForMs: 0, ...over });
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

  it("loads the engine's active model package", async () => {
    const models = { unet_name: 'ltx25-community/diffusion_models/d.gguf', clip_name: 'c', video_vae_name: 'v', audio_vae_name: 'a' };
    const asked: string[] = [];
    await runnerOf({ ltxModels: async (engineId) => (asked.push(engineId), models) }).run(flowId, 'v');
    expect(comfy.sent(await promptId())).toMatchObject({ '1': { class_type: 'LTXV25ModelsLoader', inputs: models } });
    expect(asked).toEqual(['ltx25']);
  });

  it('refuses inputs it cannot use and a stopped engine, and records nothing', async () => {
    await seed([pictureNode('p'), ltxNode({}, { looks: [{ id: 'r', strength: 1 }] })], [edge('p', 'v', 'refs')]);
    expect(await runnerOf().run(flowId, 'v')).toEqual({
      status: 400,
      body: {
        error: 'LTX-2.5 cannot use reference images (characters, places or pictures as references): connect a picture to First frame to start the clip on it, or choose a Studio engine (MiniMax H3) to use references; LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
      },
    });
    await seed([ltxNode()]);
    comfy.state.up = false;
    expect(await runnerOf().run(flowId, 'v')).toEqual({ status: 503, body: { error: 'LTX-2.5 is not running' } });
    expect(await nodeOf()).toMatchObject({ generations: [] });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('sends its first and last frames and its audio to ComfyUI first, and makes the clip as long as the audio', async () => {
    const probed: string[] = [];
    let duration = 1.9;
    const studioWith = new Proxy({} as StudioClient, {
      get: (_, name) => (name === 'probe' ? async (one: string) => (probed.push(one), { width: null, height: null, duration, sound: true }) : () => Promise.reject(new Error(`Studio was asked ${String(name)}`))),
    });
    const read: string[] = [];
    const ltxInput = async (one: string) => (read.push(one), new Blob([`bytes of ${one}`]));
    const still = node('f', 'upload', { asset: { type: 'image', path: '@media/frame-abc.png' } });
    const sound = node('s', 'upload', { name: 'Take', asset: { type: 'audio', path: 'voice/take.wav' } });
    await seed([pictureNode('p'), still, sound, ltxNode({ size: '1024x576' })], [edge('p', 'v', 'first'), edge('f', 'v', 'last'), edge('s', 'v', 'refAudios')]);
    expect(await runnerOf({ studio: studioWith, ltxInput }).run(flowId, 'v')).toMatchObject({ status: 202 });
    expect([probed, read.toSorted()]).toEqual([['voice/take.wav'], ['@media/frame-abc.png', 'scouts/p.png', 'voice/take.wav']]);
    // Named by their content in ComfyUI's input folder, with their type's suffix.
    const files = comfy.inputs();
    const named = (content: string) => Object.keys(files).find((name) => files[name] === content);
    expect(Object.keys(files).every((name) => /^spark-flow-[0-9a-f]{24}\.(png|wav)$/.test(name))).toBe(true);
    const id = await promptId();
    expect(comfy.sent(id)).toMatchObject({
      '11': { inputs: { image: named('bytes of scouts/p.png') } },
      '12': { inputs: { image: named('bytes of @media/frame-abc.png') } },
      '13': { inputs: { audio: named('bytes of voice/take.wav') } },
      '14': { inputs: { mode: 'i2v', width: 2048, height: 1152, length: 49, reference_audio: ['13', 0] } },
    });
    expect((await nodeOf())?.pendingJob?.request.params).toMatchObject({ frames: 49, first: 'scouts/p.png', last: '@media/frame-abc.png', audio: 'voice/take.wav' });

    // Audio longer than the longest clip, an input ComfyUI would not take, one we could not read: refused, nothing recorded.
    duration = 31;
    await seed([sound, ltxNode({ lipSync: false })], [edge('s', 'v', 'refAudios')]);
    expect(await runnerOf({ studio: studioWith, ltxInput }).run(flowId, 'v')).toEqual({
      status: 400,
      body: { error: 'The audio is 31 s long; LTX-2.5 makes clips of up to 20 s: trim it or connect a shorter one' },
    });
    duration = 3;
    comfy.state.uploadFails = true;
    expect(await runnerOf({ studio: studioWith, ltxInput }).run(flowId, 'v')).toEqual({
      status: 502,
      body: { error: expect.stringMatching(/^The inputs could not be sent to LTX-2.5: LTX-2.5 answered 500 to the upload of spark-flow-[0-9a-f]{24}\.wav$/) },
    });
    comfy.state.uploadFails = false;
    const unreadable = async () => Promise.reject(new Error('Studio answered 404 for /files/voice/take.wav'));
    expect(await runnerOf({ studio: studioWith, ltxInput: unreadable }).run(flowId, 'v')).toEqual({
      status: 502,
      body: { error: 'The inputs could not be sent to LTX-2.5: Studio answered 404 for /files/voice/take.wav' },
    });
    const broken = new Proxy({} as StudioClient, { get: () => () => Promise.reject(new Error('Studio is unreachable')) });
    expect(await runnerOf({ studio: broken, ltxInput }).run(flowId, 'v')).toEqual({ status: 400, body: { error: "Studio could not read Take's sound: Studio is unreachable" } });
    expect(await nodeOf()).toMatchObject({ generations: [] });
    expect((await nodeOf())?.pendingJob).toBeUndefined();
    expect(comfy.queued()).toEqual([id]);
  });

  it('lip-syncs an audio: the silence it starts with cut before it is sent, the graph guided, the original put back from there', async () => {
    const studioWith = new Proxy({} as StudioClient, {
      get: (_, name) => (name === 'probe' ? async () => ({ width: null, height: null, duration: 2.54, sound: true }) : () => Promise.reject(new Error(`Studio was asked ${String(name)}`))),
    });
    const ltxInput = async (one: string) => new Blob([`bytes of ${one}`]);
    const cuts: string[] = [];
    const ltxCut = {
      lead: async (path: string) => (cuts.push(`lead ${path}`), 0.45),
      from: async (path: string, start: number) => (cuts.push(`from ${path} ${start}`), new Blob([`${path} from ${start}`])),
    };
    const restored: unknown[][] = [];
    const ltxSound = async (_clip: string, audio: string, _signal: AbortSignal, start?: number) => (restored.push([audio, start]), '@media/ltx-restored.mp4');
    const sound = node('s', 'upload', { name: 'Take', asset: { type: 'audio', path: 'voice/take.wav' } });
    await seed([sound, ltxNode()], [edge('s', 'v', 'refAudios')]);
    expect(await runnerOf({ studio: studioWith, ltxInput, ltxSound, ltxCut }).run(flowId, 'v')).toMatchObject({ status: 202 });
    expect(cuts).toEqual(['lead voice/take.wav', 'from voice/take.wav 0.45']);
    const id = await promptId();
    const cutName = Object.entries(comfy.inputs()).find(([, content]) => content === 'voice/take.wav from 0.45')?.[0];
    expect(cutName).toMatch(/^spark-flow-[0-9a-f]{24}\.wav$/);
    // 2.54 s less 0.45 s of silence: 2.09 s, 57 frames.
    expect(comfy.sent(id)).toMatchObject({
      '13': { inputs: { audio: cutName } },
      '14': { inputs: { length: 57, prompt: expect.stringContaining('lip-syncs the vocals') } },
      '19': { class_type: 'LTXVModalityGuidance', inputs: { model: ['14', 0], modality_scale: 3 } },
      '8': { inputs: { model: ['19', 0], cfg: 3 } },
    });
    expect((await nodeOf())?.pendingJob?.request.params).toMatchObject({ audio: 'voice/take.wav', audioStart: 0.45, modality: 3, cfg: 3, frames: 57 });
    comfy.run(id);
    comfy.succeed(id);
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect(restored).toEqual([['voice/take.wav', 0.45]]);

    // An audio that cannot be read is refused before anything is sent; lip sync off cuts nothing.
    const broken = { ...ltxCut, lead: async () => Promise.reject(new Error('Finding the silence at the start of the audio failed: Invalid data')) };
    expect(await runnerOf({ studio: studioWith, ltxInput, ltxSound, ltxCut: broken }).run(flowId, 'v')).toEqual({
      status: 502,
      body: { error: "Take's sound could not be read: Finding the silence at the start of the audio failed: Invalid data" },
    });
    cuts.length = 0;
    await seed([sound, ltxNode({ lipSync: false })], [edge('s', 'v', 'refAudios')]);
    await runnerOf({ studio: studioWith, ltxInput, ltxSound, ltxCut }).run(flowId, 'v');
    expect([cuts, (await nodeOf())?.pendingJob?.request.params['audioStart']]).toEqual([[], undefined]);
    expect(comfy.sent(await promptId())).not.toHaveProperty('19');
  });

  it('gives a clip driven by an audio that audio as it was, or keeps its own and says so', async () => {
    const studioWith = new Proxy({} as StudioClient, {
      get: (_, name) => (name === 'probe' ? async () => ({ width: null, height: null, duration: 2.09, sound: true }) : () => Promise.reject(new Error(`Studio was asked ${String(name)}`))),
    });
    const ltxInput = async (one: string) => new Blob([one]);
    const restored: string[][] = [];
    let failing = false;
    const ltxSound = async (clip: string, audio: string) => {
      restored.push([clip, audio]);
      if (failing) throw new Error('Putting the original audio back failed: Invalid data found');
      return '@media/ltx-restored.mp4';
    };
    const sound = node('s', 'upload', { asset: { type: 'audio', path: 'voice/take.wav' } });
    for (const fails of [false, true]) {
      failing = fails;
      await seed([sound, ltxNode()], [edge('s', 'v', 'refAudios')]);
      await runnerOf({ studio: studioWith, ltxInput, ltxSound }).run(flowId, 'v');
      const id = await promptId();
      expect(comfy.sent(id)).toMatchObject({ '14': { inputs: { length: 57 } } });
      comfy.run(id);
      comfy.succeed(id);
      await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
      const [made] = (await nodeOf())?.generations ?? [];
      expect(restored.at(-1)).toEqual([expect.stringMatching(/^@media\/ltx-[0-9a-f]{12}\.mp4$/), 'voice/take.wav']);
      expect(made).toMatchObject(
        fails
          ? {
              status: 'ok',
              assets: [{ path: restored.at(-1)?.[0] }],
              note: "The clip keeps LTX-2.5's own audio: the original could not be put back (Putting the original audio back failed: Invalid data found)",
            }
          : { status: 'ok', assets: [{ path: '@media/ltx-restored.mp4' }] },
      );
      if (!fails) expect(made?.note).toBeUndefined();
    }
    // A clip made from no audio keeps its own: nothing to put back.
    await seed([ltxNode()]);
    await runnerOf({ ltxSound }).run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    comfy.succeed(id);
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toHaveLength(1));
    expect(restored).toHaveLength(2);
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

  it('cancels a queued run by taking it out and a running one by interrupting it, both recorded once ComfyUI confirms', async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    expect(await runner.cancel(flowId, 'v')).toMatchObject({ status: 202 });
    expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]);
    expect(comfy.queued()).toEqual([]);

    await runner.run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    await runner.cancel(flowId, 'v');
    expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }, { status: 'cancelled' }]);
    expect(comfy.calls.filter((call) => call.path === `/api/jobs/${id}/cancel`)).toHaveLength(1);
    const place = await comfyClient([ltxEngine], comfy.fetchFn, mediaDir).where(ltxEngine, id);
    expect(place).toMatchObject({ state: 'done', entry: { status: { messages: expect.arrayContaining([['execution_interrupted', { node_id: '8' }]]) } } });
  });

  it('keeps following a run ComfyUI could not cancel and says why; a run that ended first keeps how it ended', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    comfy.state.cancelFails = true;
    expect(await runner.cancel(flowId, 'v')).toEqual({ status: 502, body: { error: 'The video engine did not cancel the run: LTX-2.5 answered 500 to the cancel' } });
    expect((await nodeOf())?.pendingJob?.jobId).toBe(`ltx-${id}`);
    expect(runner.runsOn('ltx25')).toBe(1);
    // It ends as a second try is sent: ComfyUI has nothing left to cancel, and how it ended is recorded, not a cancel.
    comfy.state.cancelFails = false;
    comfy.fail(id, 'Allocation on device');
    expect([202, 409]).toContain((await runner.cancel(flowId, 'v')).status);
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'error', error: 'KSampler failed: Allocation on device' }]));
  });

  it('stops saving the clip of a run cancelled while it downloads, and keeps no file', async () => {
    comfy.state.endless = true;
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    comfy.succeed(id);
    await vi.waitFor(() => expect(comfy.calls.some((call) => call.path.startsWith('/view'))).toBe(true));
    expect(await runner.cancel(flowId, 'v')).toMatchObject({ status: 202 });
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]));
    await vi.waitFor(async () => expect(runner.runsOn('ltx25')).toBe(0));
    expect(await readdir(mediaDir)).toEqual([]);
  });

  it('records a run cancelled while queued as cancelled, also after a restart of our server', async () => {
    await runnerOf().run(flowId, 'v');
    expect(await runnerOf().cancel(flowId, 'v')).toMatchObject({ status: 202 });
    stopped.abort();
    stopped = new AbortController();
    await runnerOf().reattach();
    expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]);
    expect((await nodeOf())?.pendingJob).toBeUndefined();
  });

  it('cancels its runs for a stop of the engine, recorded once ComfyUI confirms', async () => {
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    runner.cancelRunsOn('ltx25');
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]));
    expect(comfy.calls.filter((call) => call.path === `/api/jobs/${id}/cancel`)).toHaveLength(1);
    expect((await comfyClient([ltxEngine], comfy.fetchFn, mediaDir).where(ltxEngine, id)).state).toBe('done');
  });

  it('records a run cut off by the stop of the engine as cancelled, when ComfyUI goes before it confirms', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const runner = runnerOf();
    await runner.run(flowId, 'v');
    comfy.run(await promptId());
    comfy.state.cancelFails = true;
    runner.cancelRunsOn('ltx25');
    comfy.state.up = false;
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'cancelled' }]));
  });

  it('gives a run up when the engine stays silent, and cancels it should ComfyUI come back with it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const runner = runnerOf({ ltxSilentForMs: 1000 });
    await runner.run(flowId, 'v');
    const id = await promptId();
    comfy.run(id);
    comfy.state.up = false;
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'error', error: 'LTX-2.5 stopped answering, so the run was given up' }]), { timeout: 5000, interval: 10 });
    expect(comfy.calls.some((call) => call.path === `/api/jobs/${id}/cancel`)).toBe(true);
    comfy.state.up = true;
    await vi.waitFor(async () => expect((await comfyClient([ltxEngine], comfy.fetchFn, mediaDir).where(ltxEngine, id)).state).toBe('done'));
    expect(runner.runsOn('ltx25')).toBe(0);
  });

  it('waits for a run whose submit got no clear answer; one that never comes is an error, and is cancelled if it comes late', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    comfy.state.holdSubmits = true;
    const runner = runnerOf({ ltxLookupForMs: 60_000 });
    expect(await runner.run(flowId, 'v')).toMatchObject({ status: 202 });
    // Unknown to ComfyUI, but within the submit's time: still pending, not an error.
    await sleep(30);
    expect((await nodeOf())?.generations).toEqual([]);
    comfy.arrive();
    const id = await promptId();
    await vi.waitFor(() => expect(comfy.queued()).toEqual([id]));
    comfy.run(id);
    comfy.succeed(id);
    await vi.waitFor(async () => expect((await nodeOf())?.generations).toMatchObject([{ status: 'ok' }]));

    // Past that time it is an error; when it arrives after all, it is taken out of the queue.
    const late = runnerOf({ ltxLookupForMs: 1500 });
    await late.run(flowId, 'v');
    const second = await promptId();
    await vi.waitFor(async () =>
      expect((await nodeOf())?.generations.at(-1)).toMatchObject({ status: 'error', error: 'LTX-2.5 has no record of this run: it was probably stopped or restarted' }),
    { timeout: 5000, interval: 10 });
    comfy.arrive();
    expect(comfy.queued()).toEqual([second]);
    await vi.waitFor(() => expect(comfy.queued()).toEqual([]));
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

describe('runner: an LTX run and Studio', () => {
  // A Studio with an image node's needs, the jobs it holds, and its idle memory released on request.
  let held: { id: string; title: string; status: string }[];
  let released: number;
  let submitted: string[];
  const studioOf = (): StudioClient =>
    ({
      capabilities: async () => caps,
      jobs: async () => held,
      releaseMemory: async () => ((released += 1), { ok: true }),
      submit: async (_request: unknown, title: string) => ((submitted = [...submitted, title]), { ok: true, id: 'job-1' }),
      job: async () => null,
    }) as unknown as StudioClient;
  // The real services, with LTX's health slow to answer: only our own runs on it keep Studio waiting.
  const wired = (over: Partial<Parameters<typeof createRunner>[0]> = {}) => {
    const studioClient = studioOf();
    const runner: Runner = runnerOf({
      studio: studioClient,
      studioBlocked: () => services.studioBlocked(),
      clearForRun: (id) => services.clearForRun(id),
      ...over,
    });
    const services = createServices({
      providers: [engineService(ltxEngine)],
      reachable: async () => false,
      studio: studioClient,
      runs: { runsOn: runner.runsOn, cancelRunsOn: runner.cancelRunsOn, studioActivity: runner.studioActivity },
      run: async () => ({ code: 0, timedOut: false, output: 'inactive\n' }),
    });
    return { runner, services };
  };

  beforeEach(async () => {
    held = [];
    released = 0;
    submitted = [];
    await seed([ltxNode(), node('i', 'image', { prompt: 'a fox' })]);
  });

  it("releases Studio's idle memory before each run, and refuses one while Studio is busy, naming the job", async () => {
    const { runner } = wired();
    expect(await runner.run(flowId, 'v')).toMatchObject({ status: 202 });
    expect(released).toBe(1);
    const first = await promptId();
    comfy.run(first);
    comfy.succeed(first);
    await vi.waitFor(async () => expect((await nodeOf())?.pendingJob).toBeUndefined());

    held = [{ id: 'j1', title: 'Harbour at dusk · sf-1a2b', status: 'running' }, { id: 'j0', title: 'Old', status: 'done' }];
    expect(await runner.run(flowId, 'v')).toEqual({ status: 409, body: { error: 'Studio is busy with "Harbour at dusk" (running): run LTX-2.5 once Studio is idle' } });
    held = [{ id: 'j2', title: 'Odd', status: 'paused' }];
    expect((await runner.run(flowId, 'v')).status).toBe(409);
    expect([released, comfy.queued(), runner.runsOn('ltx25')]).toEqual([1, [], 0]);
    expect((await nodeOf())?.generations).toHaveLength(1);
  });

  it('a Studio run claimed while an LTX run checks Studio is refused once its marker is written, and the marker cleared', async () => {
    // The LTX run counts as one on the engine before its own check; the Studio run passed its first check before that.
    // Its check waits until the Studio run is settled.
    let ltxRun: Promise<unknown> = Promise.resolve();
    let open = () => undefined as void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    let checks = 0;
    const { runner, services } = wired({
      clearForRun: async (id) => (await opened, services.clearForRun(id)),
      studioBlocked: async () => {
        checks += 1;
        const blocked = await services.studioBlocked();
        if (checks === 1) {
          ltxRun = runner.run(flowId, 'v');
          await vi.waitFor(() => expect(runner.runsOn('ltx25')).toBe(1));
        }
        return blocked;
      },
    });
    expect(await runner.run(flowId, 'i')).toEqual({ status: 409, body: { error: 'LTX-2.5 is loaded, so Studio cannot run now: stop it on a Video node to free the memory' } });
    expect(checks).toBe(2);
    open();
    expect(await ltxRun).toMatchObject({ status: 202 });
    expect(submitted).toEqual([]);
    expect((await nodeOf('i'))?.submitting).toBeUndefined();
    expect(comfy.queued()).toHaveLength(1);
  });

  it('runs as a step of a "Run from here": the chain itself is no Studio work', async () => {
    const { runner } = wired();
    expect(await runner.runFrom(flowId, 'v')).toMatchObject({ status: 202 });
    await vi.waitFor(() => expect(comfy.queued()).toHaveLength(1));
    expect(released).toBe(1);
  });

  it('an LTX run checked after a Studio marker is written is refused, and Studio gets its job', async () => {
    let ltxRun: Promise<unknown> = Promise.resolve();
    let checks = 0;
    const { runner, services } = wired({
      studioBlocked: async () => {
        checks += 1;
        // The second check, once the marker is written, passes: the LTX run starts right after it.
        const blocked = await services.studioBlocked();
        if (checks === 2) ltxRun = runner.run(flowId, 'v');
        return blocked;
      },
    });
    expect(await runner.run(flowId, 'i')).toMatchObject({ status: 202 });
    expect(await ltxRun).toEqual({ status: 409, body: { error: 'The flow "Test" has a run in Studio: run LTX-2.5 once it has finished, as both do not fit in memory' } });
    expect([submitted.length, comfy.queued(), released]).toEqual([1, [], 0]);
  });
});
