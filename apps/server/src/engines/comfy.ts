import { ownMediaPath, type ComfyWorkflow, type VideoEngine } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';

// A file ComfyUI saved, as `/history` lists it and `/view` serves it.
const fileSchema = z.looseObject({ filename: z.string().min(1), subfolder: z.string().catch(''), type: z.string().catch('output') });
export type ComfyFile = z.infer<typeof fileSchema>;
// One entry of `GET /history/<prompt_id>`: what each output node left, and how the run ended. `messages` are
// `[event, data]` pairs: `execution_error` (with `node_type` and `exception_message`), `execution_interrupted`, ...
const entrySchema = z.looseObject({
  outputs: z.record(z.string(), z.unknown()).catch({}),
  status: z
    .looseObject({ status_str: z.string().catch(''), completed: z.boolean().catch(false), messages: z.array(z.array(z.unknown())).catch([]) })
    .optional()
    .catch(undefined),
});
export type ComfyEntry = z.infer<typeof entrySchema>;
// `GET /queue`: each item is `[number, prompt_id, prompt, extra, outputs]`; pending ones run by number.
const itemSchema = z.array(z.unknown()).transform((item) => ({ number: Number(item[0]), id: String(item[1]) }));
const queueSchema = z.looseObject({ queue_running: z.array(itemSchema), queue_pending: z.array(itemSchema) });
const errorSchema = z.looseObject({ message: z.string().catch(''), details: z.string().catch('') });
// A refused `POST /prompt`: the whole prompt's error, and each node's.
const refusalSchema = z.looseObject({
  error: z.union([z.string(), errorSchema]).optional().catch(undefined),
  node_errors: z.record(z.string(), z.looseObject({ class_type: z.string().catch(''), errors: z.array(errorSchema).catch([]) })).catch({}),
});
const executionErrorSchema = z.looseObject({ node_type: z.string().catch(''), exception_message: z.string().catch('') });

// Where a prompt is: waiting with `ahead` before it, running, ended (its history), or unknown to ComfyUI.
export type Place = { state: 'queued'; ahead: number } | { state: 'running' } | { state: 'done'; entry: ComfyEntry } | { state: 'unknown' };
export type Ended = { ok: true; file: ComfyFile } | { ok: false; cancelled: boolean; error: string };

export type ComfyClient = {
  engines: readonly VideoEngine[];
  // Whether `health` answers within a short time.
  reachable(engine: VideoEngine): Promise<boolean>;
  // Puts `file` in ComfyUI's input folder (`POST /upload/image`, which writes any file: LoadImage and LoadAudio read
  // from there) and resolves with its name there. A file of that name with the same content is kept, not written again.
  upload(engine: VideoEngine, file: Blob, name: string): Promise<string>;
  // Queues `workflow` under our `promptId`; a refusal carries ComfyUI's reasons in words.
  submit(engine: VideoEngine, workflow: ComfyWorkflow, promptId: string): Promise<{ ok: true } | { ok: false; status: number; error: string }>;
  where(engine: VideoEngine, promptId: string): Promise<Place>;
  // Takes the prompt out of the queue, or interrupts it when it is the one running. True once ComfyUI confirms it
  // did; false when it had nothing to cancel (the run had ended, or ComfyUI does not know it). Throws when it could not.
  cancel(engine: VideoEngine, promptId: string): Promise<boolean>;
  // Saves `file` in `mediaDir` under a new name of ours and resolves with its asset path (`@media/…`); at most
  // `maxClipBytes`, cut off when `signal` aborts.
  download(engine: VideoEngine, file: ComfyFile, signal: AbortSignal): Promise<string>;
};

const words = (one: z.infer<typeof errorSchema>) => [one.message, one.details].filter(Boolean).join(': ');

// ComfyUI's refusal of a prompt in one line: "Prompt outputs failed validation: KSampler: Value not in list: …".
export function refusalText(body: unknown, status: number): string {
  const read = refusalSchema.safeParse(body).data;
  const whole = typeof read?.error === 'string' ? read.error : read?.error ? words(read.error) : '';
  const nodes = Object.values(read?.node_errors ?? {}).flatMap((one) => one.errors.map((error) => `${one.class_type || 'a node'}: ${words(error)}`));
  return [whole, ...nodes].filter(Boolean).join('; ').slice(0, 600) || `ComfyUI answered ${status}`;
}

// How a run in history ended: its clip (the first file `node` saved), cancelled, or why it failed in words.
export function endedRun(entry: ComfyEntry, node: string, label: string): Ended {
  const messages = entry.status?.messages ?? [];
  const event = (name: string) => messages.find((one) => one[0] === name)?.[1];
  if (event('execution_interrupted') !== undefined) return { ok: false, cancelled: true, error: 'Cancelled' };
  const failed = executionErrorSchema.safeParse(event('execution_error')).data;
  if (failed !== undefined) {
    const where = failed.node_type ? `${failed.node_type} failed` : `${label} failed`;
    return { ok: false, cancelled: false, error: failed.exception_message.trim() ? `${where}: ${failed.exception_message.trim().slice(0, 500)}` : where };
  }
  if (entry.status?.status_str === 'error') return { ok: false, cancelled: false, error: `${label} reported the run failed` };
  const saved = z.record(z.string(), z.unknown()).safeParse(entry.outputs[node]).data ?? {};
  const files = ['images', 'videos', 'gifs'].flatMap((key) => z.array(z.unknown()).safeParse(saved[key]).data ?? []);
  const file = files.flatMap((one) => fileSchema.safeParse(one).data ?? [])[0];
  return file === undefined ? { ok: false, cancelled: false, error: `${label} finished without a video` } : { ok: true, file };
}

// When the run began and ended on ComfyUI's clock (ms), and whether it was cold: a first run after ComfyUI started
// has nothing cached, a later one of the same workflow has its model loaders cached.
const momentSchema = z.looseObject({ timestamp: z.number().positive() });
export function runTimes(entry: ComfyEntry): { startMs?: number; endMs?: number; cold?: boolean } {
  const messages = entry.status?.messages ?? [];
  const event = (name: string) => messages.find((one) => one[0] === name)?.[1];
  const startMs = momentSchema.safeParse(event('execution_start')).data?.timestamp;
  const endMs = momentSchema.safeParse(event('execution_success')).data?.timestamp;
  const cached = z.looseObject({ nodes: z.array(z.unknown()) }).safeParse(event('execution_cached')).data?.nodes;
  return {
    ...(startMs === undefined ? {} : { startMs }),
    ...(endMs === undefined || startMs === undefined || endMs < startMs ? {} : { endMs }),
    ...(cached === undefined ? {} : { cold: cached.length === 0 }),
  };
}

const reachTimeout = 2_000;
const readTimeout = 10_000;
// A submit sends the whole workflow and ComfyUI checks it before it answers.
export const comfySubmitTimeout = 30_000;
const downloadTimeout = 10 * 60_000;
export const maxClipBytes = 2 * 1024 ** 3;

// Server-side calls to an engine's ComfyUI (`baseUrl`, on the Spark's 127.0.0.1). Network errors throw.
export function comfyClient(engines: readonly VideoEngine[], fetchFn: typeof fetch, mediaDir: string, maxBytes = maxClipBytes): ComfyClient {
  const call = (engine: VideoEngine, path: string, init: RequestInit = {}, timeout = readTimeout) =>
    fetchFn(`${engine.baseUrl}${path}`, { ...init, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(timeout) });
  const post = (engine: VideoEngine, path: string, body: unknown, timeout = readTimeout) =>
    call(engine, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, timeout);
  const read = async <T>(engine: VideoEngine, path: string, schema: z.ZodType<T>): Promise<T> => {
    const res = await call(engine, path);
    if (!res.ok) throw new Error(`${engine.label} answered ${res.status} to GET ${path}`);
    return schema.parse(await res.json());
  };
  const queue = (engine: VideoEngine) => read(engine, '/queue', queueSchema);

  return {
    engines,
    async reachable(engine) {
      try {
        return (await call(engine, engine.health, {}, reachTimeout)).ok;
      } catch {
        return false;
      }
    },
    async upload(engine, file, name) {
      const body = new FormData();
      body.append('image', file, name);
      const res = await call(engine, '/upload/image', { method: 'POST', body }, comfySubmitTimeout);
      if (!res.ok) throw new Error(`${engine.label} answered ${res.status} to the upload of ${name}`);
      const saved = z.looseObject({ name: z.string().min(1), subfolder: z.string().catch('') }).parse(await res.json());
      if (saved.subfolder !== '') throw new Error(`${engine.label} kept ${name} in ${saved.subfolder}, not in its input folder`);
      return saved.name;
    },
    async submit(engine, workflow, promptId) {
      const res = await post(engine, '/prompt', { prompt: workflow, prompt_id: promptId, client_id: 'spark-flow' }, comfySubmitTimeout);
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) return { ok: false, status: res.status, error: refusalText(body, res.status) };
      // An older ComfyUI picks its own id: we could not follow that run, so it is taken out again.
      const id = z.looseObject({ prompt_id: z.string() }).safeParse(body).data?.prompt_id;
      if (id === promptId) return { ok: true };
      if (id !== undefined) await post(engine, '/queue', { delete: [id] }).catch(() => undefined);
      return { ok: false, status: 502, error: `${engine.label} did not take the run under our id; its ComfyUI may be too old` };
    },
    async where(engine, promptId) {
      // The queue first: ComfyUI writes the history before it lets go of a run, so a run is always in one of them.
      const { queue_running: running, queue_pending: pending } = await queue(engine);
      if (running.some((one) => one.id === promptId)) return { state: 'running' };
      const mine = pending.find((one) => one.id === promptId);
      if (mine !== undefined) return { state: 'queued', ahead: running.length + pending.filter((one) => one.number < mine.number).length };
      const history = await read(engine, `/history/${encodeURIComponent(promptId)}`, z.record(z.string(), z.unknown()));
      const entry = entrySchema.safeParse(history[promptId]);
      return entry.success ? { state: 'done', entry: entry.data } : { state: 'unknown' };
    },
    async cancel(engine, promptId) {
      // ComfyUI's own cancel (server.py, `POST /api/jobs/{job_id}/cancel`) dequeues a waiting run, or interrupts it
      // only while it is still the one running, under the queue's lock: it cannot land on the next run.
      const atomic = await post(engine, `/api/jobs/${encodeURIComponent(promptId)}/cancel`, {});
      if (atomic.ok) return z.looseObject({ cancelled: z.boolean() }).parse(await atomic.json()).cancelled;
      if (atomic.status !== 404 && atomic.status !== 405) throw new Error(`${engine.label} answered ${atomic.status} to the cancel`);
      // An older ComfyUI: out of the queue first, then a look at whether it started meanwhile, then an interrupt
      // that names it (a newer ComfyUI leaves another run alone).
      const before = await queue(engine);
      const waiting = before.queue_pending.some((one) => one.id === promptId);
      if (waiting) {
        const res = await post(engine, '/queue', { delete: [promptId] });
        if (!res.ok) throw new Error(`${engine.label} answered ${res.status} to taking the run out of its queue`);
      }
      const after = waiting ? await queue(engine) : before;
      if (after.queue_pending.some((one) => one.id === promptId)) throw new Error(`${engine.label} kept the run in its queue`);
      if (!after.queue_running.some((one) => one.id === promptId)) return waiting;
      const res = await post(engine, '/interrupt', { prompt_id: promptId });
      if (!res.ok) throw new Error(`${engine.label} answered ${res.status} to the interrupt`);
      return true;
    },
    async download(engine, file, signal) {
      if (!file.filename.toLowerCase().endsWith('.mp4')) throw new Error(`${engine.label} saved ${file.filename}, not an MP4`);
      const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
      const res = await call(engine, `/view?${query}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(downloadTimeout)]) });
      if (!res.ok || res.body === null) throw new Error(`${engine.label} answered ${res.status} for its clip ${file.filename}`);
      const tooLarge = () => new Error(`${engine.label}'s clip is larger than ${(maxBytes / 1024 ** 3).toFixed(0)} GB`);
      if (Number(res.headers.get('content-length')) > maxBytes) {
        await res.body.cancel().catch(() => undefined);
        throw tooLarge();
      }
      await mkdir(mediaDir, { recursive: true });
      // Written under a dot name (never served, see media.ts) and moved in whole.
      const name = `ltx-${randomBytes(6).toString('hex')}.mp4`;
      const part = join(mediaDir, `.${name}.part`);
      let bytes = 0;
      const capped = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length;
          done(bytes > maxBytes ? tooLarge() : null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), capped, createWriteStream(part), { signal });
        await rename(part, join(mediaDir, name));
      } finally {
        await rm(part, { force: true }).catch(() => undefined);
      }
      return ownMediaPath(name);
    },
  };
}
