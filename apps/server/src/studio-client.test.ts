import { describe, expect, it, vi } from 'vitest';
import { studioClient } from './studio-client';

function stub(respond: (req: Request) => Response) {
  const calls: Request[] = [];
  const fetchFn = vi.fn(async (...args: Parameters<typeof fetch>) => {
    const req = new Request(...args);
    calls.push(req);
    return respond(req);
  });
  return { client: studioClient('http://studio.test', fetchFn), calls };
}

describe('studio client', () => {
  it("submits with a title and no Origin, and reads only the job's id", async () => {
    const { client, calls } = stub(() => Response.json({ id: 'job-1', progress: 'a shape we do not know' }));
    expect(await client.submit({ kind: 'scout', params: {} }, 'Fox · sf-1')).toEqual({ ok: true, id: 'job-1' });
    expect(calls[0]?.headers.get('origin')).toBeNull();
    expect(await calls[0]?.json()).toEqual({ kind: 'scout', params: {}, title: 'Fox · sf-1' });
  });

  it("never sends an export's mix, which our server makes, and uploads a file of ours as a form", async () => {
    const { client, calls } = stub((req) => Response.json(req.url.endsWith('/api/upload') ? { path: 'uploads/1a2b3c.mp4' } : { id: 'job-1' }));
    const mix = { clips: { db: 0, mute: true }, tracks: [], duckDb: 12 };
    await client.submit({ kind: 'export', params: { width: 1920 }, mix }, 't');
    expect(await calls[0]?.json()).toEqual({ kind: 'export', params: { width: 1920 }, title: 't' });
    expect(await client.upload(new Blob(['mp4']), 'mix-abc.mp4')).toBe('uploads/1a2b3c.mp4');
    const form = await calls[1]?.formData();
    expect(form?.get('file')).toMatchObject({ name: 'mix-abc.mp4' });
  });

  it('posts a voice or music take to its own route, with the params as the body', async () => {
    const { client, calls } = stub(() => Response.json({ id: '1110-120000-abcdef', kind: 'voice', status: 'queued' }));
    const request = { kind: 'voice', target: 'voice' as const, params: { text: 'Hi.', seed: 7 } };
    expect(await client.submit(request, 'Speech · sf-1')).toEqual({ ok: true, id: '1110-120000-abcdef' });
    expect(calls[0]?.url).toBe('http://studio.test/api/voice/takes');
    expect(await calls[0]?.json()).toEqual({ text: 'Hi.', seed: 7, title: 'Speech · sf-1' });
    await client.submit({ kind: 'music', target: 'music', params: { caption: 'jazz' } }, 't');
    expect(calls[1]?.url).toBe('http://studio.test/api/music/takes');
  });

  it("probes a clip, and fails with Studio's reason or with Studio unreachable", async () => {
    const { client, calls } = stub((req) =>
      req.url.includes('broken')
        ? Response.json({ error: 'the file is not readable media' }, { status: 400 })
        : Response.json({ width: 864, height: 480, frames: '124', duration: 5.167, sound: true }),
    );
    expect(await client.probe('renders/a b.mp4')).toMatchObject({ duration: 5.167, sound: true });
    expect(calls[0]?.url).toBe('http://studio.test/api/probe?path=renders%2Fa%20b.mp4');
    await expect(client.probe('renders/broken.mp4')).rejects.toThrow('the file is not readable media');
    const down = studioClient('http://studio.test', () => Promise.reject(new TypeError('fetch failed')));
    await expect(down.probe('renders/a.mp4')).rejects.toThrow('Studio is unreachable');
  });

  it("reads Studio's own error body", async () => {
    const { client } = stub(() => Response.json({ error: "cloning a voice needs the speaker's consent" }, { status: 400 }));
    expect(await client.submit({ kind: 'voice', target: 'voice', params: {} }, 't')).toEqual({
      ok: false,
      status: 400,
      error: "cloning a voice needs the speaker's consent",
    });
  });

  it("turns Studio's refusals, plain or 422, into text", async () => {
    const plain = stub(() => Response.json({ detail: 'a prompt is needed' }, { status: 400 }));
    expect(await plain.client.submit({ kind: 'scout', params: {} }, 't')).toEqual({ ok: false, status: 400, error: 'a prompt is needed' });
    const invalid = stub(() =>
      Response.json({ detail: [{ loc: ['body', 'params'], msg: 'Input should be a valid dictionary', type: 'dict_type' }] }, { status: 422 }),
    );
    expect(await invalid.client.submit({ kind: 'scout', params: {} }, 't')).toEqual({
      ok: false,
      status: 422,
      error: 'params: Input should be a valid dictionary',
    });
  });

  it('reads an unknown job as null and other failures as errors', async () => {
    const { client } = stub((req) =>
      req.url.endsWith('/gone') ? Response.json({ detail: 'no such job' }, { status: 404 }) : new Response('', { status: 500 }),
    );
    expect(await client.job('gone')).toBeNull();
    await expect(client.job('other')).rejects.toThrow('Studio answered 500');
  });
});
