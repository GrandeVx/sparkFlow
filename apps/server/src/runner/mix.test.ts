import type { Mix } from '@spark-flow/core';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lastLines } from '../ffprobe';
import type { CommandRunner } from '../llm/command';
import { createMixer, createSoundRestorer } from './mix';

const track = { path: 'voice/a b.wav', start: 1, in: 0, out: 2, db: 0, fadeIn: 0, fadeOut: 0, duck: false };
const mix: Mix = { clips: { db: -3, mute: false }, tracks: [track], duckDb: 12 };
// Studio's /files/, from a map of paths; a path named "hang" never answers (until it is aborted).
const files: Record<string, string> = { 'exports/e.mp4': 'video', 'voice/a b.wav': 'speech' };
let fetched: string[] = [];
const fakeFetch: typeof fetch = async (input, init) => {
  const wanted = decodeURIComponent(String(input).replace('http://studio/files/', ''));
  fetched = [...fetched, wanted];
  if (wanted.includes('hang')) {
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }));
  }
  const body = files[wanted];
  return body === undefined ? new Response('missing', { status: 404 }) : new Response(body);
};

let mediaDir = '';
let calls: string[][] = [];
beforeEach(async () => {
  mediaDir = path.join(await mkdtemp(path.join(tmpdir(), 'spark-flow-mix-')), 'media');
  calls = [];
  fetched = [];
});

// A fake ffprobe and ffmpeg: the probe says a picture of 8.25 s with a longer sound; ffmpeg writes its last argument
// (what it read), or fails as told.
function fakeRun(ffmpeg: Partial<Awaited<ReturnType<CommandRunner>>> = {}): CommandRunner {
  return async (argv) => {
    calls = [...calls, [...argv]];
    if (argv[0] === 'ffprobe') {
      const streams = [{ codec_type: 'video', width: 864, height: 480, duration: '8.250000' }, { codec_type: 'audio', duration: '8.282000' }];
      return { code: 0, timedOut: false, output: JSON.stringify({ format: { duration: '8.282000' }, streams }) };
    }
    const inputs = argv.flatMap((arg, i) => (argv[i - 1] === '-i' ? [arg] : []));
    const read = await Promise.all(inputs.map((file) => readFile(file, 'utf8')));
    if (ffmpeg.code === undefined || ffmpeg.code === 0) await writeFile(argv.at(-1) ?? '', `mixed ${read.join('+')}`);
    return { code: 0, timedOut: false, output: '', ...ffmpeg };
  };
}
const mixerOf = (run: CommandRunner, extra: { timeoutMs?: number; maxBytes?: number } = {}) => createMixer({ studioUrl: 'http://studio', fetch: fakeFetch, mediaDir, run, ...extra });
const live = () => new AbortController().signal;

describe('mixer', () => {
  it("downloads the export and the sounds, mixes them to the length of the export's picture, keeps the result and removes its work", async () => {
    const made = await mixerOf(fakeRun())('exports/e.mp4', mix, live());
    expect(made).toMatch(/^@media\/mix-[0-9a-f]{12}\.mp4$/);
    const name = made.slice('@media/'.length);
    expect(await readdir(mediaDir)).toEqual([name]);
    expect(await readFile(path.join(mediaDir, name), 'utf8')).toBe('mixed video+speech');
    const ffmpeg = calls[1] ?? [];
    expect(ffmpeg[ffmpeg.indexOf('-t') + 1]).toBe('8.25');
    const local = ffmpeg.filter((_, i) => ffmpeg[i - 1] === '-i' || i === ffmpeg.length - 1);
    expect(local.every((file) => path.isAbsolute(file))).toBe(true);
    // Named by their type's suffix only.
    expect(local.slice(0, 2).map((file) => path.basename(file))).toEqual(['input-0.mp4', 'input-1.wav']);
    expect(calls[0]?.slice(0, 3)).toEqual(['ffprobe', '-v', 'quiet']);
  });

  it('reads our own sounds from the media folder, and refuses a file of a type it does not know', async () => {
    await mkdir(mediaDir, { recursive: true });
    await writeFile(path.join(mediaDir, 'mix-abc.mp4'), 'own');
    await mixerOf(fakeRun())('exports/e.mp4', { ...mix, tracks: [{ ...track, path: '@media/mix-abc.mp4' }] }, live());
    expect(fetched).toEqual(['exports/e.mp4']);
    expect(calls[1]).toContain(path.join(path.resolve(mediaDir), 'mix-abc.mp4'));
    await expect(mixerOf(fakeRun())('exports/e.mp4', { ...mix, tracks: [{ ...track, path: 'voice/a.sh' }] }, live())).rejects.toThrow(
      'voice/a.sh is not a sound or a video the mix can read',
    );
  });

  it("fails with ffmpeg's last lines, with a missing ffprobe, a file Studio does not have or one too large, and leaves nothing behind", async () => {
    const output = 'frame=1\n\n[aac] something\nError while filtering: Invalid argument\nConversion failed!\n';
    await expect(mixerOf(fakeRun({ code: 1, output }))('exports/e.mp4', mix, live())).rejects.toThrow(
      'The audio mix failed: [aac] something / Error while filtering: Invalid argument / Conversion failed!',
    );
    const missing: CommandRunner = async () => Promise.reject(Object.assign(new Error('spawn ffprobe ENOENT'), { code: 'ENOENT' }));
    await expect(mixerOf(missing)('exports/e.mp4', mix, live())).rejects.toThrow('ffprobe is not installed on the server');
    await expect(mixerOf(fakeRun())('exports/gone.mp4', mix, live())).rejects.toThrow('Studio answered 404 for /files/exports/gone.mp4');
    await expect(mixerOf(fakeRun(), { maxBytes: 3 })('exports/e.mp4', mix, live())).rejects.toThrow('is larger than');
    expect(await readdir(mediaDir)).toEqual([]);
  });

  it('fails a download that hangs past the timeout, and stops the others when one fails', async () => {
    await expect(mixerOf(fakeRun(), { timeoutMs: 50 })('exports/hang.mp4', mix, live())).rejects.toThrow('Downloading /files/exports/hang.mp4 took longer than');
    // The export hangs while a track is missing: the mix fails with the missing track, at once, and stops the export.
    const started = Date.now();
    await expect(mixerOf(fakeRun())('exports/hang.mp4', { ...mix, tracks: [{ ...track, path: 'voice/gone.wav' }] }, live())).rejects.toThrow(
      'Studio answered 404 for /files/voice/gone.wav',
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(calls).toEqual([]);
    expect(await readdir(mediaDir)).toEqual([]);
  });

  it('stops when its run is cancelled, mid-download', async () => {
    const cancel = new AbortController();
    const made = mixerOf(fakeRun())('exports/hang.mp4', mix, cancel.signal);
    setTimeout(() => cancel.abort(), 20);
    await expect(made).rejects.toThrow('The audio mix was stopped');
    expect(await readdir(mediaDir)).toEqual([]);
  });

  it('keeps the last lines short', () => {
    expect(lastLines('a\nb\nc\nd')).toBe('b / c / d');
    expect(lastLines('x'.repeat(1000))).toHaveLength(400);
  });
});

describe("an engine's clip given its original audio", () => {
  const restorerOf = (run: CommandRunner) => createSoundRestorer({ studioUrl: 'http://studio', fetch: fakeFetch, mediaDir, run });

  it('downloads the audio, puts it under the picture to its length, keeps the new clip and removes the old one and its work', async () => {
    await mkdir(mediaDir, { recursive: true });
    await writeFile(path.join(mediaDir, 'ltx-aaa.mp4'), 'clip');
    const made = await restorerOf(fakeRun())('@media/ltx-aaa.mp4', 'voice/a b.wav', live());
    expect(made).toMatch(/^@media\/ltx-[0-9a-f]{12}\.mp4$/);
    const name = made.slice('@media/'.length);
    expect(await readdir(mediaDir)).toEqual([name]);
    expect(await readFile(path.join(mediaDir, name), 'utf8')).toBe('mixed clip+speech');
    expect(fetched).toEqual(['voice/a b.wav']);
    const ffmpeg = calls[1] ?? [];
    expect([ffmpeg[ffmpeg.indexOf('-t') + 1], ffmpeg[ffmpeg.indexOf('-c:v') + 1], ffmpeg.filter((one) => one === '-protocol_whitelist').length]).toEqual(['8.25', 'copy', 2]);
    expect(ffmpeg).not.toContain('-ss');
    // From where lip sync cut the silence: the audio's input starts there.
    await writeFile(path.join(mediaDir, 'ltx-bbb.mp4'), 'clip');
    await restorerOf(fakeRun())('@media/ltx-bbb.mp4', 'voice/a b.wav', live(), 0.403);
    const shifted = calls.at(-1) ?? [];
    expect(shifted.slice(shifted.indexOf('-ss'), shifted.indexOf('-ss') + 5)).toEqual(['-ss', '0.403', '-protocol_whitelist', 'file', '-i']);
  });

  it("fails with ffmpeg's last lines or a sound Studio does not have, keeping the old clip and no work", async () => {
    await mkdir(mediaDir, { recursive: true });
    await writeFile(path.join(mediaDir, 'ltx-aaa.mp4'), 'clip');
    await expect(restorerOf(fakeRun({ code: 1, output: 'Invalid data found' }))('@media/ltx-aaa.mp4', 'voice/a b.wav', live())).rejects.toThrow(
      'Putting the original audio back failed: Invalid data found',
    );
    await expect(restorerOf(fakeRun())('@media/ltx-aaa.mp4', 'voice/gone.wav', live())).rejects.toThrow('Studio answered 404');
    await expect(restorerOf(fakeRun())('renders/x.mp4', 'voice/a b.wav', live())).rejects.toThrow('not one of our own clips');
    expect(await readdir(mediaDir)).toEqual(['ltx-aaa.mp4']);
  });
});
