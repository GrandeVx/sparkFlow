import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CommandRunner } from '../llm/command';
import { soundCutter } from './lipSync';

describe('sound cutter', () => {
  it('runs ffmpeg on a copy of the sound in a work folder it removes, and reads its silence or its cut', async () => {
    const mediaDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-lipsync-'));
    const calls: string[][] = [];
    // silencedetect's report; a cut writes its last argument.
    const run: CommandRunner = async (argv) => {
      calls.push([...argv]);
      if (argv.includes('-ss')) await writeFile(argv.at(-1) ?? '', 'cut wav');
      return { code: 0, timedOut: false, output: '[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 0.452744 | silence_duration: 0.45\n' };
    };
    const cutter = soundCutter({ input: async (one) => new Blob([`bytes of ${one}`]), run, mediaDir });
    const signal = new AbortController().signal;
    expect(await cutter.lead('voice/take.mp3', signal)).toBe(0.403);
    expect(await (await cutter.from('voice/take.mp3', 0.403, signal)).text()).toBe('cut wav');
    expect(calls.map((argv) => argv.find((one) => one.startsWith('silencedetect')) ?? argv[argv.indexOf('-ss') + 1])).toEqual(['silencedetect=noise=-35dB:d=0.1', '0.403']);
    expect(await readdir(mediaDir)).toEqual([]);
    const failing: CommandRunner = async () => ({ code: 1, timedOut: false, output: 'Invalid data found when processing input' });
    await expect(soundCutter({ input: async () => new Blob(['x']), run: failing, mediaDir }).lead('voice/take.mp3', signal)).rejects.toThrow(
      'Finding the silence at the start of the audio failed: Invalid data found when processing input',
    );
    expect(await readdir(mediaDir)).toEqual([]);
  });
});
