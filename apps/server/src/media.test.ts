import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { CommandRunner } from './llm/command';

// A fake ffprobe: what it was asked, and a clip of 5.2 s with sound.
let probed: string[][] = [];
const run: CommandRunner = async (argv) => {
  probed = [...probed, [...argv]];
  const streams = [{ codec_type: 'video', width: 864, height: 480, duration: '5.2' }, { codec_type: 'audio' }];
  return { code: 0, timedOut: false, output: JSON.stringify({ format: { duration: '5.21' }, streams }) };
};

let mediaDir = '';
beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'spark-flow-media-'));
  mediaDir = path.join(base, 'media');
  await mkdir(path.join(mediaDir, '.mix-abc'), { recursive: true });
  await writeFile(path.join(mediaDir, 'mix-abc.mp4'), '0123456789');
  await writeFile(path.join(mediaDir, '.mix-abc', 'mixed.mp4'), 'half');
  await writeFile(path.join(base, 'secret.mp4'), 'secret');
});

const app = () => createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], media: { dir: mediaDir, run } });
const get = (url: string, headers: Record<string, string> = {}) => app().request(url, { headers: { host: 'localhost', ...headers } });

describe('our own media', () => {
  it('serves a file of ours with Range, sandboxed', async () => {
    const whole = await get('/app-api/media/mix-abc.mp4');
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('content-security-policy')).toBe('sandbox');
    expect(await whole.text()).toBe('0123456789');
    const part = await get('/app-api/media/mix-abc.mp4', { range: 'bytes=2-4' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(await part.text()).toBe('234');
  });

  it('finds nothing outside the folder, in a work folder, or missing', async () => {
    for (const url of ['/app-api/media/..%2fsecret.mp4', '/app-api/media/.mix-abc', '/app-api/media/.mix-abc%2fmixed.mp4', '/app-api/media/mix-zzz.mp4', '/app-api/media/secret.txt']) {
      expect((await get(url)).status, url).toBe(404);
    }
  });

  it('probes a file of ours as Studio probes its own, and nothing else', async () => {
    const res = await get('/app-api/media/mix-abc.mp4/probe');
    expect(await res.json()).toEqual({ width: 864, height: 480, duration: 5.21, sound: true });
    expect(probed.at(-1)?.at(-1)).toBe(path.join(mediaDir, 'mix-abc.mp4'));
    for (const url of ['/app-api/media/mix-zzz.mp4/probe', '/app-api/media/..%2fsecret.mp4/probe', '/app-api/media/.mix-abc/probe']) {
      expect((await get(url)).status, url).toBe(404);
    }
    expect(probed).toHaveLength(1);
  });
});
