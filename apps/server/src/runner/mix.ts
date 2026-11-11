import { mixArgs, ownMediaPath, type Mix } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import type { CommandResult, CommandRunner } from '../llm/command';

// Makes the sound of a finished export at `exported` (a path in Studio's data folder) as `mix` says, and resolves with
// the result's asset path (an own file, `@media/<name>`). Rejects with a reason a node can show; `signal` stops it.
export type Mixer = (exported: string, mix: Mix, signal: AbortSignal) => Promise<string>;

type MixerOptions = {
  studioUrl: string;
  fetch: typeof fetch;
  // `<DATA_DIR>/media`: the results, and the work folders while a mix runs (on the same disk, so a result is moved
  // in, never copied, and never seen half written).
  mediaDir: string;
  run: CommandRunner;
  timeoutMs?: number;
};

// What ffprobe says of the export: its streams (the picture's length, whether it has sound) and its length in all,
// which is the sound's when that runs a little longer.
const probedSchema = z.object({
  format: z.looseObject({ duration: z.coerce.number().positive() }),
  streams: z.array(z.looseObject({ codec_type: z.string(), duration: z.coerce.number().positive().optional().catch(undefined) })),
});

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// ffmpeg's last lines, in one line: what went wrong, without the whole log.
export function lastLines(output: string, count = 3): string {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(-count).join(' / ').slice(-400);
}

// A mix runs in our own process on the machine our server is on: the export and the sounds are downloaded through
// Studio's `/files/` (as the page plays them), ffmpeg mixes them in a work folder that is removed in the end, and
// the result is moved into the media folder under a new name.
export function createMixer({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 10 * 60_000 }: MixerOptions): Mixer {
  // ffmpeg runs in another folder (CommandRunner): every path it is given is absolute.
  const mediaDir = resolve(given);
  const ran = async (argv: string[], signal: AbortSignal, what: string): Promise<CommandResult> => {
    const result = await run(argv, timeoutMs, signal).catch((error: unknown) => {
      const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
      throw new Error(missing ? `${argv[0]} is not installed on the server` : `${what} could not start`, { cause: error });
    });
    if (signal.aborted) throw new Error(`${what} was stopped`);
    if (result.timedOut) throw new Error(`${what} took longer than ${timeoutMs / 60_000} min and was stopped`);
    if (result.code !== 0) throw new Error(`${what} failed: ${lastLines(result.output) || `exit code ${result.code}`}`);
    return result;
  };

  const download = async (path: string, file: string, signal: AbortSignal) => {
    const url = `${studioUrl}/files/${path.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetchFn(url, { redirect: 'manual', signal });
    if (!res.ok || res.body === null) throw new Error(`Studio answered ${res.status} for /files/${path}`);
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), createWriteStream(file), { signal });
  };

  return async (exported, mix, signal) => {
    await mkdir(mediaDir, { recursive: true });
    const work = await mkdtemp(join(mediaDir, '.mix-'));
    try {
      const video = join(work, 'export.mp4');
      const tracks = mix.tracks.map((track, i) => join(work, `track-${i + 1}${extname(track.path).toLowerCase()}`));
      await Promise.all([download(exported, video, signal), ...mix.tracks.map((track, i) => download(track.path, tracks[i] ?? '', signal))]);
      const probed = await ran(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration', '-of', 'json', video], signal, 'Reading the export');
      const read = probedSchema.safeParse(jsonOf(probed.output));
      if (!read.success) throw new Error('ffprobe could not read the length of the export');
      const duration = read.data.streams.find((stream) => stream.codec_type === 'video')?.duration ?? read.data.format.duration;
      const sound = read.data.streams.some((stream) => stream.codec_type === 'audio');
      const output = join(work, 'mixed.mp4');
      await ran(mixArgs(mix, { video, tracks, output }, { duration, sound }), signal, 'The audio mix');
      const name = `mix-${randomBytes(6).toString('hex')}.mp4`;
      await rename(output, join(mediaDir, name));
      return ownMediaPath(name);
    } finally {
      await rm(work, { recursive: true, force: true }).catch((error: unknown) => console.error(`[mix] removing ${work} failed:`, error));
    }
  };
}
