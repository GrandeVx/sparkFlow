import { assetPathSchema, ownMediaName, ownMediaPath, timingOf, trimArgs, trimRange, type Generation, type PendingJob, type TrimMedia, type TrimSpan } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { studioDownload } from '../download';
import { ffprobe, ran } from '../ffprobe';
import type { CommandRunner } from '../llm/command';
import { generation, now } from './results';

// Cuts the part `span` of the clip or sound at `path` and resolves with the part's asset path. Rejects with a reason
// a node can show; `signal` stops it.
export type Trimmer = (path: string, media: TrimMedia, span: TrimSpan, signal: AbortSignal) => Promise<string>;

type TrimOptions = {
  studioUrl: string;
  fetch: typeof fetch;
  // `<DATA_DIR>/media`: our own files, and the parts cut from any.
  mediaDir: string;
  run: CommandRunner;
  // For the download, and for each of ffprobe and ffmpeg.
  timeoutMs?: number;
  // The most a download may weigh.
  maxBytes?: number;
};

// Our own file is read where it is; one of Studio's is downloaded through its `/files/` into a work folder under the
// media folder (a dot name, never served, removed after). ffprobe reads its length, the times are taken within it,
// and ffmpeg writes the part into the media folder as `trim-<random>.mp4` (a clip) or `.wav` (a sound).
export function createTrimmer({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 5 * 60_000, maxBytes = 512 * 2 ** 20 }: TrimOptions): Trimmer {
  const mediaDir = resolve(given);
  const download = studioDownload(studioUrl, fetchFn, timeoutMs, maxBytes);

  const cut = async (file: string, media: TrimMedia, span: TrimSpan, signal: AbortSignal) => {
    const { duration, sound, width } = await ffprobe(run, file, timeoutMs, signal);
    const length = duration ?? null;
    if (length === null) throw new Error('ffprobe could not read the length of the input');
    if (media === 'video' ? (width ?? null) === null : sound !== true) throw new Error(`The input has no ${media === 'video' ? 'picture' : 'sound'}`);
    const range = trimRange(span, length);
    if (range instanceof Error) throw range;
    const name = `trim-${randomBytes(6).toString('hex')}.${media === 'video' ? 'mp4' : 'wav'}`;
    const output = join(mediaDir, name);
    try {
      await ran(run, trimArgs(file, media, range, output), timeoutMs, signal, 'Trimming');
      const written = await stat(output).then((info) => info.size > 0, () => false);
      if (!written) throw new Error('ffmpeg wrote nothing');
      return ownMediaPath(name);
    } catch (error) {
      await rm(output, { force: true });
      throw error;
    }
  };

  return async (path, media, span, signal) => {
    await mkdir(mediaDir, { recursive: true });
    const own = ownMediaName(path);
    if (own !== null) return cut(join(mediaDir, own), media, span, signal);
    const work = await mkdtemp(join(mediaDir, '.input-'));
    try {
      const file = join(work, 'input');
      await download(path, file, signal).catch((error: unknown) => {
        if (signal.aborted) throw new Error('Trimming was stopped', { cause: error });
        throw new Error(`Studio's file could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      });
      return await cut(file, media, span, signal);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}

type TrimRunOptions = {
  trim: Trimmer | undefined;
  record(flowId: string, nodeId: string, pending: PendingJob, ended: Generation): Promise<void>;
  once(key: string, task: () => Promise<void>): void;
  signal?: AbortSignal | undefined;
};

export type TrimRuns = {
  // Cuts the part and records it, or why there is none, as the node's generation. After a restart it is cut again:
  // it costs no Studio job.
  follow(flowId: string, nodeId: string, pending: PendingJob): void;
  // Stops a cut being made; false when none is (the caller records the cancel).
  stop(jobId: string): boolean;
};

const time = z.number().min(0);
const trimParamsSchema = z.object({
  media: z.enum(['video', 'audio']),
  path: assetPathSchema,
  from: z.union([z.literal('start'), time, z.object({ last: z.number().positive() })]),
  to: z.union([z.literal('end'), time]),
});

export function trimRuns({ trim, record, once, signal }: TrimRunOptions): TrimRuns {
  const cutting = new Map<string, AbortController>();
  return {
    follow(flowId, nodeId, pending) {
      once(pending.jobId, async () => {
        const { jobId, request } = pending;
        const params = trimParamsSchema.safeParse(request.params);
        const controller = new AbortController();
        cutting.set(jobId, controller);
        const startedAt = now();
        const made =
          trim === undefined
            ? Promise.reject(new Error('No trimming is configured on the server'))
            : params.success
              ? trim(params.data.path, params.data.media, params.data, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]))
              : Promise.reject(new Error('This run names no file and times to cut'));
        const ended = await made
          .then(
            (path) => generation(jobId, request, 'ok', [{ type: params.data?.media ?? 'video', path }]),
            (error: unknown) => {
              if (!controller.signal.aborted && signal?.aborted !== true) console.error(`[runner] trimming ${jobId} failed:`, error);
              return controller.signal.aborted
                ? generation(jobId, request, 'cancelled')
                : generation(jobId, request, 'error', [], error instanceof Error ? error.message : String(error));
            },
          )
          .finally(() => cutting.delete(jobId));
        const timing = timingOf({ queuedAt: pending.submittedAt, startedAt, finishedAt: ended.createdAt });
        if (signal?.aborted !== true) await record(flowId, nodeId, pending, { ...ended, timing });
      });
    },
    stop(jobId) {
      const controller = cutting.get(jobId);
      controller?.abort();
      return controller !== undefined;
    },
  };
}
