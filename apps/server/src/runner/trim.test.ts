import type { FlowNode, StudioRequest } from '@spark-flow/core';
import { caps, edge, flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore, type FlowStore } from '../flows/store';
import type { CommandRunner } from '../llm/command';
import type { StudioClient } from '../studio-client';
import { createRunner } from './runner';
import { createTrimmer, type Trimmer } from './trim';

const live = () => new AbortController().signal;

describe('trimmer', () => {
  let mediaDir = '';
  let fetched: string[] = [];
  let calls: string[][] = [];
  beforeEach(async () => {
    mediaDir = path.join(await mkdtemp(path.join(tmpdir(), 'spark-flow-trim-')), 'media');
    await mkdir(mediaDir, { recursive: true });
    await writeFile(path.join(mediaDir, 'ltx-abc.mp4'), 'mp4');
    fetched = [];
    calls = [];
  });

  // Studio's /files/: the voice take, or 404.
  const fakeFetch: typeof fetch = async (input) => {
    fetched = [...fetched, String(input)];
    return String(input).endsWith('/files/voice/a.wav') ? new Response('wav') : new Response('no', { status: 404 });
  };
  // ffprobe says a clip of 30 s with sound (or a sound of 2.09 s); ffmpeg writes its last argument.
  const fakeRun = (writes = true): CommandRunner => async (argv) => {
    calls = [...calls, [...argv]];
    if (argv[0] === 'ffprobe') {
      const sound = argv.at(-1)?.endsWith('input') === true;
      const streams = sound ? [{ codec_type: 'audio' }] : [{ codec_type: 'video', width: 864, height: 480, duration: '30' }, { codec_type: 'audio' }];
      return { code: 0, timedOut: false, output: JSON.stringify({ format: { duration: sound ? '2.09' : '30.04' }, streams }) };
    }
    if (writes) await writeFile(argv.at(-1) ?? '', 'cut');
    return { code: 0, timedOut: false, output: '' };
  };
  const trimmerOf = (run = fakeRun()) => createTrimmer({ studioUrl: 'http://studio', fetch: fakeFetch, mediaDir, run });

  it('cuts the last seconds of our own clip into the media folder as an mp4', async () => {
    const made = await trimmerOf()('@media/ltx-abc.mp4', 'video', { from: 7.04, to: 'end' }, live());
    expect(made).toMatch(/^@media\/trim-[0-9a-f]{12}\.mp4$/);
    expect((await readdir(mediaDir)).toSorted()).toEqual(['ltx-abc.mp4', made.slice('@media/'.length)].toSorted());
    const ffmpeg = calls[1] ?? [];
    expect(ffmpeg.slice(6, 14)).toEqual(['-ss', '7.04', '-t', '23', '-protocol_whitelist', 'file', '-i', path.join(path.resolve(mediaDir), 'ltx-abc.mp4')]);
    expect(ffmpeg).toContain('libx264');
    expect(fetched).toEqual([]);
    // "Last 23 s": the same cut, worked out from the length ffprobe reads now.
    await trimmerOf()('@media/ltx-abc.mp4', 'video', { from: { last: 23 }, to: 'end' }, live());
    expect(calls[3]?.slice(6, 10)).toEqual(['-ss', '7.04', '-t', '23']);
  });

  it("downloads Studio's sound, cuts it as a wav within its length, and leaves no work folder", async () => {
    const made = await trimmerOf()('voice/a.wav', 'audio', { from: 1, to: 23 }, live());
    expect(made).toMatch(/^@media\/trim-[0-9a-f]{12}\.wav$/);
    expect(fetched).toEqual(['http://studio/files/voice/a.wav']);
    expect(calls[1]?.slice(6, 10)).toEqual(['-ss', '1', '-t', '1.09']);
    expect(calls[1]).toContain('pcm_s16le');
    expect((await readdir(mediaDir)).toSorted()).toEqual(['ltx-abc.mp4', made.slice('@media/'.length)].toSorted());
  });

  it('refuses a cut past the end, a missing file of Studio and a type the file lacks, and removes what failed', async () => {
    await expect(trimmerOf()('@media/ltx-abc.mp4', 'video', { from: 30, to: 'end' }, live())).rejects.toThrow('The input is 30.04 s long; a cut from 30 s to 30.04 s is shorter than 0.1 s');
    await expect(trimmerOf()('renders/gone.mp4', 'video', { from: 'start', to: 'end' }, live())).rejects.toThrow("Studio's file could not be read: Studio answered 404 for /files/renders/gone.mp4");
    await expect(trimmerOf()('voice/a.wav', 'video', { from: 'start', to: 'end' }, live())).rejects.toThrow('The input has no picture');
    await expect(trimmerOf(fakeRun(false))('@media/ltx-abc.mp4', 'video', { from: 'start', to: 5 }, live())).rejects.toThrow('ffmpeg wrote nothing');
    expect(await readdir(mediaDir)).toEqual(['ltx-abc.mp4']);
  });
});

describe('runner: a Trim node', () => {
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
    job: async (id) => ({ id, status: 'done', outputs: [`voice/${id}.wav`], error: null }),
    cancel: async () => ({ ok: true }),
    file: async () => ({ type: 'image/png', data: new ArrayBuffer(0) }),
    upload: async (_file, name) => `uploads/${name}`,
    probe: async () => ({ width: 864, height: 480, duration: 5, sound: true }),
    releaseMemory: async () => ({ ok: true }),
    compose: async () => ({ ok: true, prompt: '' }),
  };
  const take = node('s', 'tts', { generations: [okGeneration('g-s', [{ type: 'audio', path: 'voice/a.wav' }])] });
  const runnerOf = (trim: Trimmer) =>
    createRunner({ store, studio, pollMs: 1, signal: stopped.signal, trim, toStudio: async (paths) => new Map(paths.map((one) => [one, `uploads/${one.slice(7)}`])) });
  const nodeOf = async (id: string): Promise<FlowNode | undefined> => (await store.get(flowId))?.nodes.find((one) => one.id === id);
  const seed = async (nodes: FlowNode[], edges = [edge('s', 't', 'audio')]) => {
    flowId = (await store.create('Test')).id;
    await store.update(flowId, () => makeFlow(nodes, edges, flowId));
  };

  beforeEach(async () => {
    stopped = new AbortController();
    store = createFlowStore(await mkdtemp(path.join(tmpdir(), 'spark-flow-trim-runner-')));
    sent = [];
  });
  afterEach(() => stopped.abort());

  it('refuses, cutting nothing, an input with no generation yet', async () => {
    const cut: string[] = [];
    await seed([node('s', 'tts'), node('t', 'trim', { params: { media: 'audio' } })]);
    expect(await runnerOf(async (file) => (cut.push(file), '@media/trim-a.wav')).run(flowId, 't')).toEqual({
      status: 400,
      body: { error: 's has no generation yet', problems: [{ port: 'audio', node: 's', reason: 's has no generation yet' }] },
    });
    expect(cut).toEqual([]);
  });

  it("records Studio's sound cut as an audio with its times, and an error in words", async () => {
    await seed([take, node('t', 'trim', { params: { media: 'audio', from: 15, to: 23 } })]);
    const runner = runnerOf(async (file, media, span) => (span.from === 15 ? `@media/trim-${media}${file.length}.wav` : Promise.reject(new Error('The input is 2.09 s long'))));
    expect(await runner.run(flowId, 't')).toMatchObject({ status: 202, body: { job: expect.stringMatching(/^trim-/) } });
    await vi.waitFor(async () => expect((await nodeOf('t'))?.generations).toHaveLength(1));
    expect((await nodeOf('t'))?.generations[0]).toMatchObject({
      status: 'ok',
      request: { kind: 'trim', target: 'trim', params: { media: 'audio', path: 'voice/a.wav', from: 15, to: 23 } },
      assets: [{ type: 'audio', path: '@media/trim-audio11.wav' }],
      inputsHash: expect.any(String),
      facts: { kind: 'trim', engine: 'trim' },
    });
    await store.update(flowId, (flow) => ({ ...flow, nodes: flow.nodes.map((one) => (one.id === 't' ? { ...one, params: { media: 'audio', from: 30 } } : one)) }));
    await runner.run(flowId, 't');
    await vi.waitFor(async () => expect((await nodeOf('t'))?.generations).toHaveLength(2));
    expect((await nodeOf('t'))?.generations[1]).toMatchObject({ status: 'error', error: 'The input is 2.09 s long' });
    expect(sent).toEqual([]);
    expect(await runner.studioActivity()).toBeNull();
  });

  it('sends "last N s" as it is, to be worked out against the length of the input when it is cut', async () => {
    const spans: unknown[] = [];
    await seed([take, node('t', 'trim', { params: { media: 'audio', last: 1.5 } })]);
    await runnerOf(async (_file, _media, span) => (spans.push(span), '@media/trim-last.wav')).run(flowId, 't');
    await vi.waitFor(async () => expect((await nodeOf('t'))?.generations).toMatchObject([{ status: 'ok', request: { params: { from: { last: 1.5 }, to: 'end' } } }]));
    expect(spans).toEqual([{ media: 'audio', path: 'voice/a.wav', from: { last: 1.5 }, to: 'end' }]);
  });

  it('runs from the voice: its take is cut, then uploaded to Studio as the voice of a Text to Speech node', async () => {
    await seed(
      [take, node('t', 'trim', { params: { media: 'audio', to: 1.5 } }), node('x', 'tts', { prompt: 'Hello', params: { consent: '@media/trim-abc.wav' } })],
      [edge('s', 't', 'audio'), edge('t', 'x', 'voice')],
    );
    const runner = runnerOf(async () => '@media/trim-abc.wav');
    expect(await runner.runFrom(flowId, 't')).toMatchObject({ status: 202, body: { nodes: ['t', 'x'] } });
    await vi.waitFor(async () => expect((await store.get(flowId))?.chain?.status).toBe('done'), { timeout: 3000 });
    expect((await store.get(flowId))?.chain?.steps.map((step) => step.state)).toEqual(['done', 'done']);
    expect(sent).toMatchObject([{ target: 'voice', params: { text: 'Hello', ref_audio: 'uploads/trim-abc.wav' } }]);
  });

  it('cuts again after a restart, and cancels a cut being made', async () => {
    await seed([take, node('t', 'trim', { params: { media: 'audio' } })]);
    const pending = { jobId: 'trim-1', request: { kind: 'trim', target: 'trim' as const, params: { media: 'audio', path: 'voice/a.wav', from: 'start', to: 'end' } }, submittedAt: '2026-11-12T10:00:00.000Z' };
    await store.update(flowId, (flow) => ({ ...flow, nodes: flow.nodes.map((one) => (one.id === 't' ? { ...one, pendingJob: pending } : one)) }));
    await runnerOf(async () => '@media/trim-again.wav').reattach();
    await vi.waitFor(async () => expect((await nodeOf('t'))?.generations).toMatchObject([{ status: 'ok', assets: [{ type: 'audio', path: '@media/trim-again.wav' }] }]));

    const runner = runnerOf((_file, _media, _span, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })));
    await runner.run(flowId, 't');
    expect(await runner.cancel(flowId, 't')).toMatchObject({ status: 202 });
    await vi.waitFor(async () => expect((await nodeOf('t'))?.generations.at(-1)).toMatchObject({ status: 'cancelled' }));
  });
});
