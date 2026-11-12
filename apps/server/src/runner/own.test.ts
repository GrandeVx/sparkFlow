import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inputReader, ownFile, ownUploader, withStudioPaths } from './own';

describe("a video engine's inputs", () => {
  it("reads our own files where they are and Studio's through /files/, capped, leaving no work folder", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-flow-own-'));
    await writeFile(path.join(dir, 'frame-abc.png'), 'png');
    const asked: string[] = [];
    const fetchFn: typeof fetch = async (url) => {
      asked.push(String(url));
      return String(url).endsWith('/missing.wav') ? new Response('no', { status: 404 }) : new Response('x'.repeat(String(url).endsWith('/big.wav') ? 20 : 4));
    };
    const read = inputReader('http://studio.test', fetchFn, dir, 1_000, 10);
    const signal = new AbortController().signal;
    expect(await (await read('@media/frame-abc.png', signal)).text()).toBe('png');
    expect(await (await read('voice/a take.wav', signal)).text()).toBe('xxxx');
    expect(asked).toEqual(['http://studio.test/files/voice/a%20take.wav']);
    await expect(read('voice/missing.wav', signal)).rejects.toThrow('Studio answered 404 for /files/voice/missing.wav');
    await expect(read('voice/big.wav', signal)).rejects.toThrow('/files/voice/big.wav is larger than');
    expect(await readdir(dir)).toEqual(['frame-abc.png']);
  });
});

describe('own files sent to Studio', () => {
  it('uploads each own file once, again after a failure, and leaves Studio paths alone', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-flow-own-'));
    await writeFile(path.join(dir, 'mix-abc.mp4'), 'mp4');
    const sent: string[] = [];
    let failing = true;
    const toStudio = ownUploader(async (file, name) => {
      sent.push(`${name}:${await file.text()}`);
      if (failing) throw new Error('Studio did not take the upload');
      return `uploads/${name}`;
    }, dir);
    await expect(toStudio(['@media/mix-abc.mp4'])).rejects.toThrow('Studio did not take the upload');
    failing = false;
    const copies = await toStudio(['@media/mix-abc.mp4', 'renders/x.mp4', '@media/../x.mp4']);
    expect([...copies]).toEqual([['@media/mix-abc.mp4', 'uploads/mix-abc.mp4']]);
    await toStudio(['@media/mix-abc.mp4']);
    expect(sent).toEqual(['mix-abc.mp4:mp4', 'mix-abc.mp4:mp4']);
  });

  it('names the copies wherever the request names an own file', () => {
    const request = { kind: 'video', params: { image: 'a.png', reference_videos: ['@media/m.mp4', 'b.mp4'], clips: [{ path: '@media/m.mp4' }] } };
    expect(withStudioPaths(request, new Map([['@media/m.mp4', 'uploads/m.mp4']])).params).toEqual({
      image: 'a.png',
      reference_videos: ['uploads/m.mp4', 'b.mp4'],
      clips: [{ path: 'uploads/m.mp4' }],
    });
  });

  it('sends a still of ours to Studio as a PNG, and reads it where it is for an LLM', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-flow-own-'));
    await writeFile(path.join(dir, 'frame-abc.png'), 'png');
    const toStudio = ownUploader(async (file, name) => `uploads/${name}:${await file.text()}`, dir);
    expect([...(await toStudio(['@media/frame-abc.png']))]).toEqual([['@media/frame-abc.png', 'uploads/frame-abc.png:png']]);
    const read = ownFile(async (one) => ({ type: 'image/jpeg', data: new TextEncoder().encode(`studio:${one}`).buffer }), dir);
    const own = await read('@media/frame-abc.png');
    expect([own.type, new TextDecoder().decode(own.data)]).toEqual(['image/png', 'png']);
    expect(new TextDecoder().decode((await read('uploads/a.png')).data)).toBe('studio:uploads/a.png');
  });
});
