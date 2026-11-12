import { mkdir, mkdtemp, readdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sweepMedia } from './sweep';

const old = new Date(Date.now() - 60 * 60_000);

async function setup() {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'spark-flow-sweep-'));
  const mediaDir = path.join(dataDir, 'media');
  await mkdir(path.join(mediaDir, '.mix-abc'), { recursive: true });
  await mkdir(path.join(dataDir, 'flows'));
  await mkdir(path.join(dataDir, 'library', 'character-1'), { recursive: true });
  await writeFile(path.join(mediaDir, '.mix-abc', 'mixed.mp4'), 'half');
  await writeFile(path.join(mediaDir, '.ltx-aaa.mp4.part'), 'half');
  await mkdir(path.join(mediaDir, '.input-abc'));
  for (const name of ['mix-kept.mp4', 'mix-copied.mp4', 'ltx-library.mp4', 'mix-gone.mp4', 'ltx-gone.mp4', 'mix-new.mp4', 'notes.txt', 'frame-kept.png', 'frame-gone.png', 'mix-odd.png', 'trim-kept.wav', 'trim-gone.wav']) {
    await writeFile(path.join(mediaDir, name), name);
    if (name !== 'mix-new.mp4') await utimes(path.join(mediaDir, name), old, old);
  }
  // A generation, an Upload node's file in another flow (a duplicate), and a library flow's.
  await writeFile(path.join(dataDir, 'flows', 'a.json'), JSON.stringify({ nodes: [{ generations: [{ assets: [{ path: '@media/mix-kept.mp4' }, { path: '@media/frame-kept.png' }, { path: '@media/trim-kept.wav' }] }] }] }));
  await writeFile(path.join(dataDir, 'flows', 'b.json'), JSON.stringify({ nodes: [{ asset: { path: '@media/mix-copied.mp4' } }] }));
  await writeFile(path.join(dataDir, 'library', 'character-1', 'flow.json'), JSON.stringify({ x: '@media/ltx-library.mp4' }));
  return { dataDir, mediaDir };
}

describe('media sweep', () => {
  it('removes our files nothing names, once old enough, and keeps any file named anywhere', async () => {
    const { dataDir, mediaDir } = await setup();
    expect((await sweepMedia({ dataDir, mediaDir })).toSorted()).toEqual(['frame-gone.png', 'ltx-gone.mp4', 'mix-gone.mp4', 'trim-gone.wav']);
    expect((await readdir(mediaDir)).toSorted()).toEqual(['.input-abc', '.ltx-aaa.mp4.part', '.mix-abc', 'frame-kept.png', 'ltx-library.mp4', 'mix-copied.mp4', 'mix-kept.mp4', 'mix-new.mp4', 'mix-odd.png', 'notes.txt', 'trim-kept.wav']);
  });

  it('on start, also removes what a stop left half made', async () => {
    const { dataDir, mediaDir } = await setup();
    expect((await sweepMedia({ dataDir, mediaDir, atStart: true })).toSorted()).toEqual(['.input-abc', '.ltx-aaa.mp4.part', '.mix-abc', 'frame-gone.png', 'ltx-gone.mp4', 'mix-gone.mp4', 'trim-gone.wav']);
  });
});
