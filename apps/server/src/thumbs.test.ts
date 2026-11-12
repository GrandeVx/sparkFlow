import { mkdir, mkdtemp, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { StudioFileError, type Download } from './download';
import type { CommandRunner } from './llm/command';
import { createThumbs, snapWidth, thumbable, thumbKey, type Thumbs } from './thumbs';

// A fake Studio (has every path but `gone.png`) and a fake ffmpeg (writes a 10-byte "thumb" naming its width), each
// held until `release()` when `hold` is set, and counting what is at work at once.
function setup({ hold = false, fail = false } = {}) {
  let downloads: string[] = [];
  let runs: string[][] = [];
  let busy = 0;
  let mostBusy = 0;
  let waiting: (() => void)[] = [];
  const held = () => (hold ? new Promise<void>((resolve) => (waiting = [...waiting, resolve])) : Promise.resolve());
  const download: Download = async (file, to) => {
    downloads = [...downloads, file];
    if (file.endsWith('gone.png')) throw new StudioFileError(`Studio answered 404 for /files/${file}`, 404);
    await writeFile(to, 'original');
  };
  const run: CommandRunner = async (argv) => {
    runs = [...runs, [...argv]];
    busy += 1;
    mostBusy = Math.max(mostBusy, busy);
    await held();
    busy -= 1;
    if (fail) return { code: 1, timedOut: false, output: 'Invalid data found when processing input' };
    const scale = argv[argv.indexOf('-vf') + 1] ?? '';
    await writeFile(argv.at(-1) ?? '', `w${/\d+/.exec(scale)?.[0] ?? ''}`.padEnd(10, '.'));
    return { code: 0, timedOut: false, output: '' };
  };
  const release = () => {
    const [next, ...rest] = waiting;
    waiting = rest;
    next?.();
  };
  return { download, run, release, seen: () => ({ downloads, runs, mostBusy, waiting: waiting.length }) };
}

async function folders() {
  const base = await mkdtemp(path.join(tmpdir(), 'spark-flow-thumbs-'));
  const dir = path.join(base, 'thumbs');
  const mediaDir = path.join(base, 'media');
  await mkdir(mediaDir);
  await writeFile(path.join(mediaDir, 'mix-abc.mp4'), 'clip');
  return { dir, mediaDir };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};

describe('thumb widths and paths', () => {
  it('snaps a width up to the next one made, the widest past it', () => {
    expect([1, 96, 97, 384, 385, 1024, 5000].map(snapWidth)).toEqual([96, 96, 384, 384, 1024, 1024, 1024]);
  });

  it('takes a picture or a clip, of Studio or ours, and nothing outside', () => {
    expect(['renders/a.png', 'uploads/b.JPG', 'renders/c.mp4', '@media/mix-abc.mp4', '@media/frame-abc.png'].every(thumbable)).toBe(true);
    for (const bad of ['../x.png', '/etc/x.png', 'a/../../x.png', 'a\\x.png', '@media/../x.png', '@media/x.png', 'voice/a.wav', 'notes.txt', '']) {
      expect(thumbable(bad), bad).toBe(false);
    }
  });
});

describe('thumbs', () => {
  it('makes a thumb once, from one download, and reads it again from the cache', async () => {
    const fake = setup();
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    const file = await thumbs.file('renders/a.png', 1024);
    expect(await thumbs.file('renders/a.png', 1024)).toBe(file);
    expect(await readFile(file, 'utf8')).toContain('1024');
    expect(fake.seen().downloads).toEqual(['renders/a.png']);
    expect(fake.seen().runs).toHaveLength(1);
    expect(fake.seen().runs[0]?.slice(0, 7)).toEqual(['ffmpeg', '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i']);
    // The download and ffmpeg's output are gone; the thumb is named by its key.
    expect(await readdir(path.dirname(file))).toEqual([`${thumbKey('renders/a.png', 1024)}.webp`]);
  });

  it('makes the smaller thumbs of a file from its widest one, downloading it once', async () => {
    const fake = setup();
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    const small = await thumbs.file('renders/a.png', 96);
    await thumbs.file('renders/a.png', 384);
    const widest = await thumbs.file('renders/a.png', 1024);
    expect(fake.seen().downloads).toEqual(['renders/a.png']);
    expect(fake.seen().runs.map((argv) => argv[7])).toEqual([expect.stringContaining('.src'), widest, widest]);
    expect(await readFile(small, 'utf8')).toContain('96');
  });

  it('shares one making between requests at once, and makes at most two at a time', async () => {
    const fake = setup({ hold: true });
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    const asked = [thumbs.file('a.png', 1024), thumbs.file('a.png', 1024), thumbs.file('b.png', 1024), thumbs.file('c.png', 1024)];
    await until(() => fake.seen().waiting === 2);
    expect(fake.seen().runs).toHaveLength(2);
    fake.release();
    await until(() => fake.seen().waiting === 2);
    fake.release();
    fake.release();
    const [one, same, ...rest] = await Promise.all(asked);
    expect(same).toBe(one);
    expect(rest).toHaveLength(2);
    expect(fake.seen().downloads.toSorted()).toEqual(['a.png', 'b.png', 'c.png']);
    expect(fake.seen().mostBusy).toBe(2);
  });

  it('reads our own files where they are, and finds none that is missing', async () => {
    const fake = setup();
    const { dir, mediaDir } = await folders();
    const thumbs = createThumbs({ dir, mediaDir, download: fake.download, run: fake.run });
    await thumbs.file('@media/mix-abc.mp4', 384);
    expect(fake.seen().downloads).toEqual([]);
    expect(fake.seen().runs[0]?.[7]).toBe(path.join(mediaDir, 'mix-abc.mp4'));
    await expect(thumbs.file('@media/mix-zzz.mp4', 384)).rejects.toMatchObject({ status: 404 });
  });

  it('fails with 404 when Studio has no such file and 502 when ffmpeg cannot make it, and keeps nothing', async () => {
    const fake = setup({ fail: true });
    const { dir, mediaDir } = await folders();
    const thumbs = createThumbs({ dir, mediaDir, download: fake.download, run: fake.run });
    await expect(thumbs.file('renders/gone.png', 96)).rejects.toMatchObject({ status: 404 });
    await expect(thumbs.file('renders/bad.png', 96)).rejects.toMatchObject({ status: 502, message: expect.stringContaining('Invalid data') });
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes the thumbs used longest ago past the cap, and on start what a stop left half made', async () => {
    const fake = setup();
    const { dir, mediaDir } = await folders();
    // Each thumb weighs 10 bytes: three fit.
    const thumbs = createThumbs({ dir, mediaDir, download: fake.download, run: fake.run, maxCacheBytes: 30 });
    let made: string[] = [];
    for (const [i, name] of ['a.png', 'b.png', 'c.png'].entries()) {
      const file = await thumbs.file(name, 1024);
      const time = new Date(Date.now() - (10 - i) * 60_000);
      await utimes(file, time, time);
      made = [...made, file];
    }
    // `a` is asked for again: it is now the one used last.
    await thumbs.file('a.png', 1024);
    await writeFile(path.join(dir, '.half.part'), 'half');
    expect(await thumbs.prune(true)).toBe(1);
    await thumbs.file('d.png', 1024);
    // Making `d` put the thumbs over the cap: the prune it started is the one waited for here.
    await thumbs.prune();
    const left = await readdir(dir);
    expect(left).toHaveLength(3);
    expect(left).not.toContain(path.basename(made[1] ?? ''));
    expect(left).toContain(path.basename(made[0] ?? ''));
  });
});

describe('GET /app-api/thumbs', () => {
  const appOf = (thumbs: Thumbs) => createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], thumbs });
  const get = (thumbs: Thumbs, query: string, headers: Record<string, string> = {}) =>
    appOf(thumbs).request(`/app-api/thumbs?${query}`, { headers: { host: 'localhost', ...headers } });

  it('serves a thumb for good, sandboxed, with its ETag', async () => {
    const fake = setup();
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    const res = await get(thumbs, 'path=renders%2Fa.png&w=500');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-security-policy')).toBe('sandbox');
    const etag = `"${thumbKey('renders/a.png', 1024)}"`;
    expect(res.headers.get('etag')).toBe(etag);
    expect(await res.text()).toContain('1024');
    expect((await get(thumbs, 'path=renders%2Fa.png&w=1024', { 'if-none-match': etag })).status).toBe(304);
    expect(fake.seen().runs).toHaveLength(1);
  });

  it('refuses paths and widths it does not take, and answers failures as JSON', async () => {
    const fake = setup({ fail: true });
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    for (const query of ['path=..%2Fx.png&w=96', 'path=%2Fetc%2Fx.png&w=96', 'path=a.wav&w=96', 'path=a.png&w=abc', 'path=a.png&w=0', 'path=a.png', 'w=96']) {
      expect((await get(thumbs, query)).status, query).toBe(400);
    }
    const gone = await get(thumbs, 'path=renders%2Fgone.png&w=96');
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: 'Studio has no file renders/gone.png' });
    const bad = await get(thumbs, 'path=renders%2Fbad.png&w=96');
    expect(bad.status).toBe(502);
    expect(await bad.json()).toMatchObject({ error: expect.stringContaining('Making the thumbnail failed') });
    expect(fake.seen().downloads).toEqual(['renders/gone.png', 'renders/bad.png']);
  });

  it('is behind the request guard', async () => {
    const fake = setup();
    const thumbs = createThumbs({ ...(await folders()), download: fake.download, run: fake.run });
    expect((await get(thumbs, 'path=a.png&w=96', { host: 'evil.test' })).status).toBe(403);
  });
});
