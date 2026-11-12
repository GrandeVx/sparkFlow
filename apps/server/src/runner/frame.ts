import { assetPathSchema, frameArgs, ownMediaName, ownMediaPath, timingOf, type FrameAt, type Generation, type PendingJob } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { ffprobe, ran } from '../ffprobe';
import type { CommandRunner } from '../llm/command';
import { refused } from '../studio-client';
import { generation, now } from './results';

// Takes the still at `at` of the clip at `video` and resolves with the still's asset path. Rejects with a reason a
// node can show; `signal` stops it.
export type FrameExtractor = (video: string, at: FrameAt, signal: AbortSignal) => Promise<string>;

type FrameOptions = {
  studioUrl: string;
  fetch: typeof fetch;
  // `<DATA_DIR>/media`: our own clips, and the stills taken from them.
  mediaDir: string;
  run: CommandRunner;
  // For Studio's answer, and for each of ffprobe and ffmpeg.
  timeoutMs?: number;
};

const seconds = (value: number) => `${Math.round(value * 100) / 100} s`;

// A clip in Studio's data folder: Studio's `POST /api/frame` saves the still under its uploads/ and answers at once
// (no job); it refuses a time past the clip's end. One of our own clips (`@media/…`): our ffmpeg writes the still into
// the media folder as `frame-<random>.png`, after ffprobe says the time is within the clip.
export function createFrameExtractor({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 60_000 }: FrameOptions): FrameExtractor {
  const mediaDir = resolve(given);

  const fromStudio = async (path: string, at: FrameAt, signal: AbortSignal) => {
    const res = await fetchFn(`${studioUrl}/api/frame`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, at }),
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    }).catch((error: unknown) => {
      if (signal.aborted) throw new Error('Taking the frame was stopped', { cause: error });
      throw new Error('Studio is unreachable or too slow: it took no frame', { cause: error });
    });
    if (!res.ok) throw new Error(`Studio took no frame: ${(await refused(res)).error}`);
    const answer = z.looseObject({ path: assetPathSchema }).safeParse(await res.json().catch(() => null));
    if (!answer.success || !answer.data.path.toLowerCase().endsWith('.png')) throw new Error('Studio answered unexpectedly: it gave no picture');
    return answer.data.path;
  };

  const ours = async (name: string, at: FrameAt, signal: AbortSignal) => {
    const file = join(mediaDir, name);
    if (typeof at === 'number') {
      const { picture, duration } = await ffprobe(run, file, timeoutMs, signal);
      const length = picture ?? duration ?? null;
      if (length === null) throw new Error('ffprobe could not read the length of the clip');
      if (at > length) throw new Error(`The clip is ${seconds(length)} long; ${seconds(at)} is past its end`);
    }
    await mkdir(mediaDir, { recursive: true });
    const still = `frame-${randomBytes(6).toString('hex')}.png`;
    const output = join(mediaDir, still);
    try {
      await ran(run, frameArgs(file, at, output), timeoutMs, signal, 'Taking the frame');
      // ffmpeg writes nothing, and says nothing, for a time it finds no frame at.
      const written = await stat(output).then((info) => info.size > 0, () => false);
      if (!written) throw new Error(`ffmpeg found no frame ${typeof at === 'number' ? `at ${seconds(at)}` : `(${at})`}`);
      return ownMediaPath(still);
    } catch (error) {
      await rm(output, { force: true });
      throw error;
    }
  };

  return (video, at, signal) => {
    const own = ownMediaName(video);
    return own === null ? fromStudio(video, at, signal) : ours(own, at, signal);
  };
}

type FrameRunOptions = {
  extract: FrameExtractor | undefined;
  record(flowId: string, nodeId: string, pending: PendingJob, ended: Generation): Promise<void>;
  once(key: string, task: () => Promise<void>): void;
  signal?: AbortSignal | undefined;
};

export type FrameRuns = {
  // Takes the frame and records the still, or why there is none, as the node's generation. After a restart it is
  // taken again: it costs no Studio job.
  follow(flowId: string, nodeId: string, pending: PendingJob): void;
  // Stops a frame being taken; false when none is (the caller records the cancel).
  stop(jobId: string): boolean;
};

const frameParamsSchema = z.object({ video: assetPathSchema, at: z.union([z.literal('first'), z.literal('last'), z.number().min(0)]) });

export function frameRuns({ extract, record, once, signal }: FrameRunOptions): FrameRuns {
  const taking = new Map<string, AbortController>();
  return {
    follow(flowId, nodeId, pending) {
      once(pending.jobId, async () => {
        const { jobId, request } = pending;
        const params = frameParamsSchema.safeParse(request.params);
        const controller = new AbortController();
        taking.set(jobId, controller);
        const startedAt = now();
        const made = extract === undefined
          ? Promise.reject(new Error('No frame extraction is configured on the server'))
          : params.success
            ? extract(params.data.video, params.data.at, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]))
            : Promise.reject(new Error('This run names no clip and time to take a frame at'));
        const ended = await made.then(
          (path) => generation(jobId, request, 'ok', [{ type: 'image', path }]),
          (error: unknown) => {
            if (!controller.signal.aborted && signal?.aborted !== true) console.error(`[runner] taking frame ${jobId} failed:`, error);
            return controller.signal.aborted
              ? generation(jobId, request, 'cancelled')
              : generation(jobId, request, 'error', [], error instanceof Error ? error.message : String(error));
          },
        ).finally(() => taking.delete(jobId));
        const timing = timingOf({ queuedAt: pending.submittedAt, startedAt, finishedAt: ended.createdAt });
        if (signal?.aborted !== true) await record(flowId, nodeId, pending, { ...ended, timing });
      });
    },
    stop(jobId) {
      const controller = taking.get(jobId);
      controller?.abort();
      return controller !== undefined;
    },
  };
}
