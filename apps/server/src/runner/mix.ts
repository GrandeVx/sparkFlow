import { mixArgs, ownMediaName, ownMediaPath, uploadSuffixes, type Mix } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { ffprobe, ran } from '../ffprobe';
import type { CommandRunner } from '../llm/command';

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
  // For each download, and for each of ffprobe and ffmpeg.
  timeoutMs?: number;
  // The most a download may weigh.
  maxBytes?: number;
};

// A file is named in the work folder by its type's suffix, as Studio's upload knows them: never by what the path says.
const suffixes = [...uploadSuffixes.video, ...uploadSuffixes.audio];
function suffixOf(path: string): string {
  const suffix = suffixes.find((one) => path.toLowerCase().endsWith(one));
  if (suffix === undefined) throw new Error(`${path} is not a sound or a video the mix can read`);
  return suffix;
}

const gigabytes = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

// A mix runs in our own process on the machine our server is on: the export and the sounds are downloaded through
// Studio's `/files/` (as the page plays them; our own files are read where they are), ffmpeg mixes them in a work
// folder that is removed in the end, and the result is moved into the media folder under a new name. The first
// download to fail stops the others before the work folder goes.
export function createMixer({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 10 * 60_000, maxBytes = 2 * 2 ** 30 }: MixerOptions): Mixer {
  // ffmpeg runs in another folder (CommandRunner): every path it is given is absolute.
  const mediaDir = resolve(given);

  const download = async (path: string, file: string, signal: AbortSignal) => {
    const url = `${studioUrl}/files/${path.split('/').map(encodeURIComponent).join('/')}`;
    const timer = AbortSignal.timeout(timeoutMs);
    const within = AbortSignal.any([signal, timer]);
    try {
      const res = await fetchFn(url, { redirect: 'manual', signal: within });
      if (!res.ok || res.body === null) throw new Error(`Studio answered ${res.status} for /files/${path}`);
      let bytes = 0;
      const capped = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length;
          done(bytes > maxBytes ? new Error(`/files/${path} is larger than ${gigabytes(maxBytes)}`) : null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), capped, createWriteStream(file), { signal: within });
    } catch (error) {
      if (timer.aborted && !signal.aborted) throw new Error(`Downloading /files/${path} took longer than ${timeoutMs / 60_000} min`, { cause: error });
      throw error;
    }
  };

  return async (exported, mix, signal) => {
    const stop = new AbortController();
    const linked = AbortSignal.any([signal, stop.signal]);
    await mkdir(mediaDir, { recursive: true });
    const work = await mkdtemp(join(mediaDir, '.mix-'));
    try {
      // An own file is read where it is; any other is downloaded into the work folder.
      const local = (path: string, i: number) => {
        const own = ownMediaName(path);
        return own === null ? { path, file: join(work, `input-${i}${suffixOf(path)}`) } : { path: null, file: join(mediaDir, own) };
      };
      const inputs = [exported, ...mix.tracks.map((track) => track.path)].map(local);
      const fetched = await Promise.allSettled(
        inputs.flatMap(({ path, file }) =>
          path === null
            ? []
            : [
                download(path, file, linked).catch((error: unknown) => {
                  stop.abort();
                  throw error;
                }),
              ],
        ),
      );
      if (signal.aborted) throw new Error('The audio mix was stopped');
      // The first failure, not the downloads it stopped.
      const errors: unknown[] = fetched.flatMap((one) => (one.status === 'rejected' ? [one.reason] : []));
      if (errors.length > 0) throw errors.find((error) => !(error instanceof Error && error.name === 'AbortError')) ?? errors[0];
      const [video, ...tracks] = inputs.map((input) => input.file);
      const probe = await ffprobe(run, video ?? '', timeoutMs, linked);
      const duration = probe.picture ?? probe.duration ?? null;
      if (duration === null) throw new Error('ffprobe could not read the length of the export');
      const output = join(work, 'mixed.mp4');
      await ran(run, mixArgs(mix, { video: video ?? '', tracks, output }, { duration, sound: probe.sound === true }), timeoutMs, linked, 'The audio mix');
      const name = `mix-${randomBytes(6).toString('hex')}.mp4`;
      await rename(output, join(mediaDir, name));
      return ownMediaPath(name);
    } catch (error) {
      stop.abort();
      throw error;
    } finally {
      await rm(work, { recursive: true, force: true }).catch((error: unknown) => console.error(`[mix] removing ${work} failed:`, error));
    }
  };
}

// Removes one of our own files (a mix whose node moved on before it was recorded).
export const discarder = (mediaDir: string) => async (path: string) => {
  const own = ownMediaName(path);
  if (own !== null) await rm(join(resolve(mediaDir), own), { force: true });
};
