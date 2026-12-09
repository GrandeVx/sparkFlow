import { leadingSilence, silenceArgs, soundFromArgs } from '@spark-flow/core';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ran } from '../ffprobe';
import type { CommandRunner } from '../llm/command';
import type { InputReader } from './ltx';

// Lip sync's work on the sound of an LTX run, read by its asset path: how much silence it starts with, and the sound
// without it (a WAV) to send to the engine. Each rejects with a reason a node can show; `signal` stops it.
export type SoundCutter = {
  lead(path: string, signal: AbortSignal): Promise<number>;
  from(path: string, start: number, signal: AbortSignal): Promise<Blob>;
};

// ffmpeg runs on a copy of the sound in a work folder under the media folder (a dot name, never served), removed after.
export function soundCutter({ input, run, mediaDir: given, timeoutMs = 2 * 60_000 }: { input: InputReader; run: CommandRunner; mediaDir: string; timeoutMs?: number }): SoundCutter {
  const mediaDir = resolve(given);
  const within = async <T>(path: string, signal: AbortSignal, task: (file: string, work: string) => Promise<T>): Promise<T> => {
    await mkdir(mediaDir, { recursive: true });
    const work = await mkdtemp(join(mediaDir, '.input-'));
    try {
      const file = join(work, 'sound');
      await writeFile(file, new Uint8Array(await (await input(path, signal)).arrayBuffer()));
      return await task(file, work);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  };
  return {
    lead: (path, signal) => within(path, signal, async (file) => leadingSilence((await ran(run, silenceArgs(file), timeoutMs, signal, 'Finding the silence at the start of the audio')).output)),
    from: (path, start, signal) =>
      within(path, signal, async (file, work) => {
        const output = join(work, 'cut.wav');
        await ran(run, soundFromArgs(file, start, output), timeoutMs, signal, 'Cutting the silence at the start of the audio');
        return new Blob([new Uint8Array(await readFile(output))]);
      }),
  };
}
