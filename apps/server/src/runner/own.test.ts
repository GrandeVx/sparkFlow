import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownUploader, withStudioPaths } from './own';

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
});
