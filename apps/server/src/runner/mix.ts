import { ltxSoundArgs, mixArgs, ownMediaName, ownMediaPath, uploadSuffixes, type Mix } from '@spark-flow/core';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { studioDownload } from '../download';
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

// A mix runs in our own process on the machine our server is on: the export and the sounds are downloaded through
// Studio's `/files/` (as the page plays them; our own files are read where they are), ffmpeg mixes them in a work
// folder that is removed in the end, and the result is moved into the media folder under a new name. The first
// download to fail stops the others before the work folder goes.
export function createMixer({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 10 * 60_000, maxBytes = 2 * 2 ** 30 }: MixerOptions): Mixer {
  // ffmpeg runs in another folder (CommandRunner): every path it is given is absolute.
  const mediaDir = resolve(given);

  const download = studioDownload(studioUrl, fetchFn, timeoutMs, maxBytes);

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

// Gives the clip at `clip` (one of our own files, an engine's) the audio at `audio` (a path in Studio's data folder) in
// place of its own, from `start` s (0 by default), and resolves with the new clip's asset path; the old clip is
// removed. Rejects with a reason a node can show; `signal` stops it.
export type SoundRestorer = (clip: string, audio: string, signal: AbortSignal, start?: number) => Promise<string>;

// As a mix: the audio is downloaded through Studio's `/files/` into a work folder (a `.mix-` one, which a start sweeps),
// ffprobe reads the clip's length, ffmpeg writes the new clip there, and it is moved into the media folder.
export function createSoundRestorer({ studioUrl, fetch: fetchFn, mediaDir: given, run, timeoutMs = 10 * 60_000, maxBytes = 2 * 2 ** 30 }: MixerOptions): SoundRestorer {
  const mediaDir = resolve(given);
  const download = studioDownload(studioUrl, fetchFn, timeoutMs, maxBytes);
  return async (clip, audio, signal, start = 0) => {
    const own = ownMediaName(clip);
    if (own === null) throw new Error(`${clip} is not one of our own clips`);
    const video = join(mediaDir, own);
    const work = await mkdtemp(join(mediaDir, '.mix-'));
    try {
      const sound = join(work, `audio${suffixOf(audio)}`);
      await download(audio, sound, signal);
      const probe = await ffprobe(run, video, timeoutMs, signal);
      const duration = probe.picture ?? probe.duration ?? null;
      if (duration === null) throw new Error('ffprobe could not read the length of the clip');
      const output = join(work, 'clip.mp4');
      await ran(run, ltxSoundArgs({ video, audio: sound, output }, duration, start), timeoutMs, signal, 'Putting the original audio back');
      const name = `ltx-${randomBytes(6).toString('hex')}.mp4`;
      await rename(output, join(mediaDir, name));
      await rm(video, { force: true });
      return ownMediaPath(name);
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
