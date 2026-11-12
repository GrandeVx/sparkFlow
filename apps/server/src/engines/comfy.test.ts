import { ltxWorkflow } from '@spark-flow/core';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { comfyClient, endedRun, refusalText, runTimes } from './comfy';
import { fakeComfy, ltxEngine } from './comfy.fake';

const params = { engine: 'ltx25', prompt: 'A fox.', negative: '', width: 1280, height: 704, frames: 121, steps: 8, cfg: 1, seed: 7 };
const workflow = ltxWorkflow(params, 'video/spark-flow');
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

let comfy: ReturnType<typeof fakeComfy>;
let mediaDir = '';
let client: ReturnType<typeof comfyClient>;

beforeEach(async () => {
  comfy = fakeComfy();
  mediaDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-comfy-'));
  client = comfyClient([ltxEngine], comfy.fetchFn, mediaDir);
});

describe('ComfyUI client', () => {
  it('is reachable while its health path answers', async () => {
    expect(await client.reachable(ltxEngine)).toBe(true);
    comfy.state.up = false;
    expect(await client.reachable(ltxEngine)).toBe(false);
  });

  it('queues the workflow under our prompt id, and says where it is: queued behind others, running, done, unknown', async () => {
    expect(await client.submit(ltxEngine, workflow, id(1))).toEqual({ ok: true });
    expect(comfy.calls.at(-1)).toEqual({ method: 'POST', path: '/prompt', body: { prompt: workflow, prompt_id: id(1), client_id: 'spark-flow' } });
    await client.submit(ltxEngine, workflow, id(2));
    expect(await client.where(ltxEngine, id(2))).toEqual({ state: 'queued', ahead: 1 });
    comfy.run(id(1));
    expect(await client.where(ltxEngine, id(1))).toEqual({ state: 'running' });
    expect(await client.where(ltxEngine, id(2))).toEqual({ state: 'queued', ahead: 1 });
    comfy.succeed(id(1));
    expect(await client.where(ltxEngine, id(1))).toMatchObject({ state: 'done' });
    expect(await client.where(ltxEngine, id(2))).toEqual({ state: 'queued', ahead: 0 });
    expect(await client.where(ltxEngine, id(3))).toEqual({ state: 'unknown' });
  });

  it("says why ComfyUI refused a prompt, and takes back a run queued under another id", async () => {
    const refused = ltxWorkflow({ ...params, prompt: 'refuse me' }, 'video/spark-flow');
    expect(await client.submit(ltxEngine, refused, id(1))).toEqual({
      ok: false,
      status: 400,
      error: "Prompt outputs failed validation; KSampler: Value not in list: sampler_name: 'eulr'",
    });
    comfy.state.ignoreId = true;
    expect(await client.submit(ltxEngine, workflow, id(2))).toMatchObject({ ok: false, status: 502 });
    expect(comfy.queued()).toEqual([]);
    expect(refusalText(null, 500)).toBe('ComfyUI answered 500');
    expect(refusalText({ error: 'Bad request' }, 400)).toBe('Bad request');
  });

  it("cancels with ComfyUI's own cancel: a queued run is taken out, a running one interrupted, an ended one is not touched", async () => {
    await client.submit(ltxEngine, workflow, id(1));
    await client.submit(ltxEngine, workflow, id(2));
    expect(await client.cancel(ltxEngine, id(2))).toBe(true);
    expect(comfy.calls.at(-1)).toEqual({ method: 'POST', path: `/api/jobs/${id(2)}/cancel`, body: {} });
    expect(comfy.queued()).toEqual([id(1)]);
    comfy.run(id(1));
    expect(await client.cancel(ltxEngine, id(1))).toBe(true);
    const place = await client.where(ltxEngine, id(1));
    expect(place.state === 'done' && endedRun(place.entry, '10', 'LTX-2.5')).toEqual({ ok: false, cancelled: true, error: 'Cancelled' });
    // Nothing left to cancel: it says so, and nothing else is sent.
    expect(await client.cancel(ltxEngine, id(1))).toBe(false);
    expect(comfy.calls.filter((call) => call.method === 'POST' && (call.path === '/interrupt' || call.path === '/queue'))).toEqual([]);
    comfy.state.cancelFails = true;
    await expect(client.cancel(ltxEngine, id(3))).rejects.toThrow(/answered 500 to the cancel/);
  });

  it('on an older ComfyUI, takes a run out of the queue, then interrupts it by name if it started meanwhile', async () => {
    comfy.state.atomic = false;
    await client.submit(ltxEngine, workflow, id(1));
    await client.submit(ltxEngine, workflow, id(2));
    expect(await client.cancel(ltxEngine, id(2))).toBe(true);
    expect(comfy.queued()).toEqual([id(1)]);
    expect(comfy.calls.filter((call) => call.path === '/interrupt')).toEqual([]);
    // It leaves the queue for the running slot just as it is taken out.
    comfy.state.startsOnDelete = id(1);
    expect(await client.cancel(ltxEngine, id(1))).toBe(true);
    expect(comfy.calls.filter((call) => call.path === '/interrupt').map((call) => call.body)).toEqual([{ prompt_id: id(1) }]);
    const place = await client.where(ltxEngine, id(1));
    expect(place.state === 'done' && endedRun(place.entry, '10', 'LTX-2.5')).toMatchObject({ cancelled: true });
    expect(await client.cancel(ltxEngine, id(3))).toBe(false);
  });

  it("reads how a run ended: its clip, or the failing node's words", async () => {
    await client.submit(ltxEngine, workflow, id(1));
    comfy.run(id(1));
    comfy.fail(id(1), 'Allocation on device would exceed allowed memory.\n');
    const failed = await client.where(ltxEngine, id(1));
    expect(failed.state === 'done' && endedRun(failed.entry, '10', 'LTX-2.5')).toEqual({
      ok: false,
      cancelled: false,
      error: 'KSampler failed: Allocation on device would exceed allowed memory.',
    });
    await client.submit(ltxEngine, workflow, id(2));
    comfy.run(id(2));
    comfy.succeed(id(2));
    const made = await client.where(ltxEngine, id(2));
    expect(made.state === 'done' && endedRun(made.entry, '10', 'LTX-2.5')).toEqual({
      ok: true,
      file: { filename: 'spark-flow_00001_.mp4', subfolder: 'video', type: 'output' },
    });
    expect(endedRun({ outputs: {}, status: { status_str: 'success', completed: true, messages: [] } }, '10', 'LTX-2.5')).toEqual({
      ok: false,
      cancelled: false,
      error: 'LTX-2.5 finished without a video',
    });
  });

  it('downloads a clip into the media folder under a name of ours, and refuses what is not an MP4', async () => {
    const file = { filename: 'spark-flow_00001_.mp4', subfolder: 'video', type: 'output' };
    const asset = await client.download(ltxEngine, file, new AbortController().signal);
    expect(asset).toMatch(/^@media\/ltx-[0-9a-f]{12}\.mp4$/);
    expect(comfy.calls.at(-1)?.path).toBe('/view?filename=spark-flow_00001_.mp4&subfolder=video&type=output');
    expect(await readFile(path.join(mediaDir, asset.slice('@media/'.length)), 'utf8')).toBe('mp4:spark-flow_00001_.mp4');
    await expect(client.download(ltxEngine, { ...file, filename: 'x.webm' }, new AbortController().signal)).rejects.toThrow(/not an MP4/);
    await expect(client.download(ltxEngine, { ...file, filename: 'gone.mp4' }, new AbortController().signal)).rejects.toThrow(/answered 404/);
    // No half-written file is left behind.
    expect(await readdir(mediaDir)).toEqual([asset.slice('@media/'.length)]);
  });

  it('cuts off a clip over the size cap, or one whose download is aborted, and leaves no file', async () => {
    const file = { filename: 'spark-flow_00001_.mp4', subfolder: 'video', type: 'output' };
    comfy.state.endless = true;
    const capped = comfyClient([ltxEngine], comfy.fetchFn, mediaDir, 64 * 1024);
    await expect(capped.download(ltxEngine, file, new AbortController().signal)).rejects.toThrow(/clip is larger than/);
    const stop = new AbortController();
    const cut = client.download(ltxEngine, file, stop.signal);
    stop.abort();
    await expect(cut).rejects.toThrow();
    expect(await readdir(mediaDir)).toEqual([]);
  });
});

describe('runTimes', () => {
  const entry = (cached: string[]) => ({
    outputs: {},
    status: {
      status_str: 'success',
      completed: true,
      messages: [
        ['execution_start', { prompt_id: 'p', timestamp: 1_000 }],
        ['execution_cached', { nodes: cached, prompt_id: 'p', timestamp: 1_001 }],
        ['execution_success', { prompt_id: 'p', timestamp: 41_000 }],
      ],
    },
  });
  it("reads ComfyUI's start and end, and calls a run with nothing cached cold", () => {
    expect(runTimes(entry([]))).toEqual({ startMs: 1_000, endMs: 41_000, cold: true });
    expect(runTimes(entry(['1', '2']))).toEqual({ startMs: 1_000, endMs: 41_000, cold: false });
    expect(runTimes({ outputs: {} })).toEqual({});
  });
});
