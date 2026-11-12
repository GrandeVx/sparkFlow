import type { FlowNode, StudioRequest } from '@spark-flow/core';
import { caps, edge, flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { CommandRunner } from '../llm/command';
import type { StudioClient } from '../studio-client';
import { createFrameExtractor, type FrameExtractor } from './frame';
import { createRunner } from './runner';

const live = () => new AbortController().signal;

describe('frame extractor', () => {
  let mediaDir = '';
  let posted: unknown[] = [];
  let calls: string[][] = [];
  beforeEach(async () => {
    mediaDir = path.join(await mkdtemp(path.join(tmpdir(), 'spark-flow-frame-')), 'media');
    await mkdir(mediaDir, { recursive: true });
    await writeFile(path.join(mediaDir, 'mix-abc.mp4'), 'mp4');
    posted = [];
    calls = [];
  });

  // Studio's /api/frame as read on the Spark: a still under uploads/, or `{ error }` for a time past the end.
  const fakeFetch: typeof fetch = async (input, init) => {
    const body: unknown = JSON.parse(String(init?.body));
    posted = [...posted, { url: String(input), body }];
    const at = (body as { at: unknown }).at;
    return typeof at === 'number' && at > 5.2
      ? Response.json({ error: 'the clip is 5.2 seconds long' }, { status: 400 })
      : Response.json({ path: 'uploads/a_last_19f65d.png' });
  };
  // ffprobe says a clip of 5.04 s; ffmpeg writes its last argument unless told it finds no frame.
  const fakeRun = (writes = true): CommandRunner => async (argv) => {
    calls = [...calls, [...argv]];
    if (argv[0] === 'ffprobe') return { code: 0, timedOut: false, output: JSON.stringify({ format: { duration: '5.1' }, streams: [{ codec_type: 'video', duration: '5.04' }] }) };
    if (writes) await writeFile(argv.at(-1) ?? '', 'png');
    return { code: 0, timedOut: false, output: '' };
  };
  const extractorOf = (run = fakeRun()) => createFrameExtractor({ studioUrl: 'http://studio', fetch: fakeFetch, mediaDir, run });

  it("asks Studio for a still of Studio's clip, and reports its refusal of a time past the end", async () => {
    expect(await extractorOf()('renders/a.mp4', 'last', live())).toBe('uploads/a_last_19f65d.png');
    expect(posted).toEqual([{ url: 'http://studio/api/frame', body: { path: 'renders/a.mp4', at: 'last' } }]);
    await expect(extractorOf()('renders/a.mp4', 7, live())).rejects.toThrow('Studio took no frame: the clip is 5.2 seconds long');
    expect(calls).toEqual([]);
  });

  it('takes a still of our own clip with ffmpeg into the media folder, after checking the time is within it', async () => {
    const made = await extractorOf()('@media/mix-abc.mp4', 2.5, live());
    expect(made).toMatch(/^@media\/frame-[0-9a-f]{12}\.png$/);
    expect((await readdir(mediaDir)).toSorted()).toEqual([made.slice('@media/'.length), 'mix-abc.mp4'].toSorted());
    const ffmpeg = calls[1] ?? [];
    expect(ffmpeg.slice(6, 12)).toEqual(['-ss', '2.5', '-protocol_whitelist', 'file', '-i', path.join(path.resolve(mediaDir), 'mix-abc.mp4')]);
    expect(posted).toEqual([]);
  });

  it('refuses a time past the end of our own clip, and removes what ffmpeg left when it found no frame', async () => {
    await expect(extractorOf()('@media/mix-abc.mp4', 6, live())).rejects.toThrow('The clip is 5.04 s long; 6 s is past its end');
    expect(calls.map((argv) => argv[0])).toEqual(['ffprobe']);
    await expect(extractorOf(fakeRun(false))('@media/mix-abc.mp4', 'last', live())).rejects.toThrow('ffmpeg found no frame (last)');
    expect(await readdir(mediaDir)).toEqual(['mix-abc.mp4']);
  });
});

describe('runner: a Frame node', () => {
  let store: FlowStore;
  let flowId = '';
  let stopped = new AbortController();
  let sent: StudioRequest[] = [];
  // A Studio whose jobs are done at their first poll. Nothing here reaches the real one.
  const studio: StudioClient = {
    capabilities: async () => caps,
    submit: async (request) => {
      sent = [...sent, request];
      return { ok: true, id: `job-${sent.length}` };
    },
    jobs: async () => [],
    job: async (id) => ({ id, status: 'done', outputs: [`edits/${id}.png`], error: null }),
    cancel: async () => ({ ok: true }),
    file: async () => ({ type: 'image/png', data: new ArrayBuffer(0) }),
    upload: async (_file, name) => `uploads/${name}`,
    probe: async () => ({ width: 864, height: 480, duration: 5, sound: true }),
    releaseMemory: async () => ({ ok: true }),
    compose: async () => ({ ok: true, prompt: '' }),
  };
  const ownClip = node('v', 'video', { generations: [okGeneration('g-v', [{ type: 'video', path: '@media/ltx-abc.mp4' }])] });
  const runnerOf = (frame: FrameExtractor) =>
    createRunner({ store, studio, pollMs: 1, signal: stopped.signal, frame, toStudio: async (paths) => new Map(paths.map((one) => [one, `uploads/${one.slice(7)}`])) });
  const nodeOf = async (id: string): Promise<FlowNode | undefined> => (await store.get(flowId))?.nodes.find((one) => one.id === id);
  const seed = async (nodes: FlowNode[], edges = [edge('v', 'f', 'video')]) => {
    flowId = (await store.create('Test')).id;
    await store.update(flowId, () => makeFlow(nodes, edges, flowId));
  };

  beforeEach(async () => {
    stopped = new AbortController();
    store = createFlowStore(await mkdtemp(path.join(tmpdir(), 'spark-flow-frame-runner-')));
    sent = [];
  });
  afterEach(() => stopped.abort());

  it('refuses, taking nothing, a clip with no generation yet', async () => {
    const taken: string[] = [];
    await seed([node('v', 'video'), node('f', 'frame')]);
    expect(await runnerOf(async (video) => (taken.push(video), '@media/frame-a.png')).run(flowId, 'f')).toEqual({
      status: 400,
      body: { error: 'v has no generation yet', problems: [{ port: 'video', node: 'v', reason: 'v has no generation yet' }] },
    });
    expect(taken).toEqual([]);
    expect(await nodeOf('f')).toMatchObject({ generations: [] });
  });

  it('records the still as an image with what it was made from, and an error in words', async () => {
    await seed([ownClip, node('f', 'frame', { params: { at: 1.25 } })]);
    const runner = runnerOf(async (video, at) => (at === 1.25 ? `@media/frame-${video.length}.png` : Promise.reject(new Error('The clip is 5 s long; 9 s is past its end'))));
    expect(await runner.run(flowId, 'f')).toMatchObject({ status: 202, body: { job: expect.stringMatching(/^frame-/) } });
    await vi.waitFor(async () => expect((await nodeOf('f'))?.generations).toHaveLength(1));
    expect((await nodeOf('f'))?.generations[0]).toMatchObject({
      status: 'ok',
      request: { kind: 'frame', target: 'frame', params: { video: '@media/ltx-abc.mp4', at: 1.25 } },
      assets: [{ type: 'image', path: '@media/frame-18.png' }],
      inputsHash: expect.any(String),
    });
    expect((await nodeOf('f'))?.pendingJob).toBeUndefined();
    await store.update(flowId, (flow) => ({ ...flow, nodes: flow.nodes.map((one) => (one.id === 'f' ? { ...one, params: { at: 9 } } : one)) }));
    await runner.run(flowId, 'f');
    await vi.waitFor(async () => expect((await nodeOf('f'))?.generations).toHaveLength(2));
    expect((await nodeOf('f'))?.generations[1]).toMatchObject({ status: 'error', error: 'The clip is 5 s long; 9 s is past its end' });
    expect(sent).toEqual([]);
    expect(await runner.studioActivity()).toBeNull();
  });

  it('runs from the clip: the still is taken, then uploaded to Studio and edited by the Image node', async () => {
    await seed([ownClip, node('f', 'frame', { params: { at: 'last' } }), node('i', 'image', { prompt: 'make it night' })], [edge('v', 'f', 'video'), edge('f', 'i', 'images')]);
    const runner = runnerOf(async () => '@media/frame-abc.png');
    expect(await runner.runFrom(flowId, 'f')).toMatchObject({ status: 202, body: { nodes: ['f', 'i'] } });
    await vi.waitFor(async () => expect((await store.get(flowId))?.chain?.status).toBe('done'), { timeout: 3000 });
    expect((await store.get(flowId))?.chain?.steps.map((step) => step.state)).toEqual(['done', 'done']);
    expect(sent).toMatchObject([{ kind: 'edit', params: { image: 'uploads/frame-abc.png', prompt: 'make it night' } }]);
  });

  it('cancels a still being taken', async () => {
    await seed([ownClip, node('f', 'frame')]);
    const runner = runnerOf((_video, _at, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })));
    await runner.run(flowId, 'f');
    expect(await runner.cancel(flowId, 'f')).toMatchObject({ status: 202 });
    await vi.waitFor(async () => expect((await nodeOf('f'))?.generations).toMatchObject([{ status: 'cancelled' }]));
  });
});
