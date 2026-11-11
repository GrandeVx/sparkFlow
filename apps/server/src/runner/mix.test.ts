import type { Mix } from '@spark-flow/core';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommandRunner } from '../llm/command';
import { createMixer, lastLines } from './mix';

const mix: Mix = { clips: { db: -3, mute: false }, tracks: [{ path: 'voice/a b.wav', start: 1, in: 0, out: 2, db: 0, fadeIn: 0, fadeOut: 0 }] };
// Studio's /files/, from a map of paths.
const files: Record<string, string> = { 'exports/e.mp4': 'video', 'voice/a b.wav': 'speech' };
const fakeFetch: typeof fetch = async (input) => {
  const wanted = decodeURIComponent(String(input).replace('http://studio/files/', ''));
  const body = files[wanted];
  return body === undefined ? new Response('missing', { status: 404 }) : new Response(body);
};

let mediaDir = '';
let calls: string[][] = [];
beforeEach(async () => {
  mediaDir = path.join(await mkdtemp(path.join(tmpdir(), 'spark-flow-mix-')), 'media');
  calls = [];
});

// A fake ffprobe and ffmpeg: the probe says a picture of 8.25 s with a longer sound; ffmpeg writes its last argument, or fails as told.
function fakeRun(ffmpeg: Partial<Awaited<ReturnType<CommandRunner>>> = {}): CommandRunner {
  return async (argv) => {
    calls = [...calls, [...argv]];
    if (argv[0] === 'ffprobe') return { code: 0, timedOut: false, output: JSON.stringify({ format: { duration: '8.282000' }, streams: [{ codec_type: 'video', duration: '8.250000' }, { codec_type: 'audio', duration: '8.282000' }] }) };
    const inputs = argv.flatMap((arg, i) => (argv[i - 1] === '-i' ? [arg] : []));
    const read = await Promise.all(inputs.map((file) => readFile(file, 'utf8')));
    if (ffmpeg.code === undefined || ffmpeg.code === 0) await writeFile(argv.at(-1) ?? '', `mixed ${read.join('+')}`);
    return { code: 0, timedOut: false, output: '', ...ffmpeg };
  };
}
const mixerOf = (run: CommandRunner) => createMixer({ studioUrl: 'http://studio', fetch: fakeFetch, mediaDir, run });

describe('mixer', () => {
  it("downloads the export and the sounds, mixes them to the length of the export's picture, keeps the result and removes its work", async () => {
    const made = await mixerOf(fakeRun())('exports/e.mp4', mix, new AbortController().signal);
    expect(made).toMatch(/^@media\/mix-[0-9a-f]{12}\.mp4$/);
    const name = made.slice('@media/'.length);
    expect(await readdir(mediaDir)).toEqual([name]);
    expect(await readFile(path.join(mediaDir, name), 'utf8')).toBe('mixed video+speech');
    const ffmpeg = calls[1] ?? [];
    expect(ffmpeg[ffmpeg.indexOf('-t') + 1]).toBe('8.25');
    expect(ffmpeg.filter((arg, i) => ffmpeg[i - 1] === '-i' || i === ffmpeg.length - 1).every((file) => path.isAbsolute(file))).toBe(true);
    expect(ffmpeg[ffmpeg.indexOf('-filter_complex') + 1]).toContain('[0:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=-3dB[a0]');
  });

  it("fails with ffmpeg's last lines, with a missing ffmpeg or a file Studio does not have, and leaves nothing behind", async () => {
    const output = 'frame=1\n\n[aac] something\nError while filtering: Invalid argument\nConversion failed!\n';
    await expect(mixerOf(fakeRun({ code: 1, output }))('exports/e.mp4', mix, new AbortController().signal)).rejects.toThrow(
      'The audio mix failed: [aac] something / Error while filtering: Invalid argument / Conversion failed!',
    );
    const missing: CommandRunner = async () => Promise.reject(Object.assign(new Error('spawn ffprobe ENOENT'), { code: 'ENOENT' }));
    await expect(mixerOf(missing)('exports/e.mp4', mix, new AbortController().signal)).rejects.toThrow('ffprobe is not installed on the server');
    await expect(mixerOf(fakeRun())('exports/gone.mp4', mix, new AbortController().signal)).rejects.toThrow('Studio answered 404 for /files/exports/gone.mp4');
    expect(await readdir(mediaDir)).toEqual([]);
  });

  it('keeps the last lines short', () => {
    expect(lastLines('a\nb\nc\nd')).toBe('b / c / d');
    expect(lastLines('x'.repeat(1000))).toHaveLength(400);
  });
});
