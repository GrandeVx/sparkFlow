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
