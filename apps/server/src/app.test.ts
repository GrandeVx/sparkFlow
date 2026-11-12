import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';

const studioUrl = 'http://studio.test:7870';
const allowedHosts = ['127.0.0.1', 'localhost'];

function setup(respond: (req: Request) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const calls: Request[] = [];
  const fetchStub = vi.fn(async (...args: Parameters<typeof fetch>) => {
    const req = new Request(...args);
    calls.push(req);
    return respond(req);
  });
  return { app: createApp({ studioUrl, allowedHosts, fetch: fetchStub }), calls };
}

const post = (headers: Record<string, string>) =>
  ({ method: 'POST', body: '{}', headers: { 'content-type': 'application/json', ...headers } }) as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('allowlist', () => {
  it('forwards a listed route with its query string', async () => {
    const { app, calls } = setup();
    const res = await app.request('/api/jobs/abc?x=1');
    expect(res.status).toBe(200);
    expect(calls[0]?.url).toBe(`${studioUrl}/api/jobs/abc?x=1`);
  });

  it('returns 404 for an unlisted route without calling Studio', async () => {
    const { app, calls } = setup();
    const res = await app.request('/api/admin/update');
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('releases memory with a fixed request, never what the browser sent, and does not proxy Studio\'s route', async () => {
    const { app, calls } = setup();
    const res = await app.request('/app-api/memory/release?modules=bolt', { ...post({}), body: '{"modules":["bolt"]}' });
    expect(res.status).toBe(204);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(`${studioUrl}/api/memory/release`);
    expect(await calls[0]?.text()).toBe('{}');
    expect((await app.request('/api/memory/release', post({}))).status).toBe(404);
    expect(calls).toHaveLength(1);
  });

  it('reports a refused or failed release as 502', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await setup(() => new Response('no', { status: 400 })).app.request('/app-api/memory/release', post({}))).status).toBe(502);
    const down = setup(() => {
      throw new Error('down');
    });
    expect((await down.app.request('/app-api/memory/release', post({}))).status).toBe(502);
  });

  it('returns 404 for a listed path with the wrong method', async () => {
    const { app, calls } = setup();
    const res = await app.request('/api/state', { method: 'POST' });
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('host allowlist', () => {
  it('rejects a forged Host on GET', async () => {
    const { app, calls } = setup();
    const res = await app.request('/api/state', { headers: { host: 'evil.test:7880' } });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('rejects a rebinding write whose Origin matches the forged Host', async () => {
    const { app, calls } = setup();
    const res = await app.request(
      '/api/estimate',
      post({ host: 'evil.test:7880', origin: 'http://evil.test:7880' }),
    );
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('accepts an allowed host on any port', async () => {
    const { app } = setup();
    const res = await app.request('/api/state', { headers: { host: 'localhost:5173' } });
    expect(res.status).toBe(200);
  });
});

describe('csrf guard', () => {
  it('rejects a write whose Origin differs from Host, or cannot be parsed', async () => {
    const { app, calls } = setup();
    const other = await app.request('/api/estimate', post({ host: 'localhost:7880', origin: 'http://evil.test' }));
    const opaque = await app.request('/api/estimate', post({ host: 'localhost:7880', origin: 'null' }));
    expect(other.status).toBe(403);
    expect(opaque.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('accepts a same-origin write and a write without Origin', async () => {
    const { app, calls } = setup();
    const same = await app.request('/api/estimate', post({ host: 'localhost:5173', origin: 'http://localhost:5173' }));
    const none = await app.request('/api/estimate', post({ host: 'localhost:7880' }));
    expect(same.status).toBe(200);
    expect(none.status).toBe(200);
    expect(await calls[0]?.text()).toBe('{}');
  });
});

describe('the guard on the Spark, port 7880', () => {
  const names = ['gx10-spark', '100.64.0.7', 'gx10-spark.tail1234.ts.net'];
  const spark = () => createApp({ studioUrl, allowedHosts: names, fetch: async () => Response.json({ ok: true }) });

  it('takes a same-origin write by each name the Spark is reached by', async () => {
    for (const name of names) {
      const res = await spark().request('/api/estimate', post({ host: `${name}:7880`, origin: `http://${name}:7880` }));
      expect(res.status, name).toBe(200);
    }
  });

  it('rejects a write from another of its names, another port, or a name not listed', async () => {
    const app = spark();
    expect((await app.request('/api/estimate', post({ host: '100.64.0.7:7880', origin: 'http://gx10-spark:7880' }))).status).toBe(403);
    expect((await app.request('/api/estimate', post({ host: 'gx10-spark:7880', origin: 'http://gx10-spark:7870' }))).status).toBe(403);
    expect((await app.request('/api/state', { headers: { host: 'localhost:7880' } })).status).toBe(403);
  });
});

describe('forwarding', () => {
  it('forwards only allowlisted request headers', async () => {
    const { app, calls } = setup();
    await app.request('/api/state', {
      headers: {
        host: 'localhost:7880',
        origin: 'http://localhost:7880',
        referer: 'http://localhost:7880/',
        cookie: 'a=b',
        authorization: 'Bearer x',
        expect: '100-continue',
        'x-forwarded-for': '1.2.3.4',
        'x-http-method-override': 'DELETE',
        'sec-fetch-site': 'same-origin',
        accept: 'application/json',
        'last-event-id': '7',
      },
    });
    expect(Object.fromEntries(calls[0]?.headers ?? [])).toEqual({ accept: 'application/json', 'last-event-id': '7' });
    expect(calls[0]?.redirect).toBe('manual');
  });

  it("forwards a model install as Studio's local check needs it: JSON, the body, and no Origin or Sec-Fetch-Site", async () => {
    const { app, calls } = setup();
    const browser = { host: 'localhost:7880', origin: 'http://localhost:7880', 'sec-fetch-site': 'same-origin' };
    const res = await app.request('/api/discover/install', { ...post(browser), body: '{"need":"flux3k-fast"}' });
    expect(res.status).toBe(200);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(`${studioUrl}/api/discover/install`);
    expect(calls[0]?.headers.get('content-type')).toBe('application/json');
    expect(calls[0]?.headers.get('origin')).toBeNull();
    expect(calls[0]?.headers.get('sec-fetch-site')).toBeNull();
    expect(await calls[0]?.text()).toBe('{"need":"flux3k-fast"}');
    expect((await app.request('/api/discover/install')).status).toBe(200);
    expect((await app.request('/api/discover/install/cancel', post({}))).status).toBe(200);
    expect(calls.map((one) => `${one.method} ${new URL(one.url).pathname}`).slice(1)).toEqual(['GET /api/discover/install', 'POST /api/discover/install/cancel']);
  });

  it('forwards Range and returns 206 with Content-Range untouched', async () => {
    const { app, calls } = setup(
      () => new Response('abc', { status: 206, headers: { 'content-range': 'bytes 0-2/100' } }),
    );
    const res = await app.request('/files/renders/a.mp4', { headers: { range: 'bytes=0-2' } });
    expect(calls[0]?.headers.get('range')).toBe('bytes=0-2');
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-2/100');
    expect(await res.text()).toBe('abc');
  });

  it('drops cookies and CORS headers, and sandboxes /files', async () => {
    const { app } = setup(
      () =>
        new Response('x', {
          headers: { 'set-cookie': 'a=b', 'access-control-allow-origin': '*', 'content-type': 'image/svg+xml' },
        }),
    );
    const file = await app.request('/files/scouts/a.svg');
    expect(file.headers.get('set-cookie')).toBeNull();
    expect(file.headers.get('access-control-allow-origin')).toBeNull();
    expect(file.headers.get('content-type')).toBe('image/svg+xml');
    expect(file.headers.get('content-security-policy')).toBe('sandbox');
    const api = await app.request('/api/state');
    expect(api.headers.get('content-security-policy')).toBeNull();
  });

  it("passes Studio's status and error body through", async () => {
    const { app } = setup(() => Response.json({ error: 'no such job' }, { status: 404 }));
    const res = await app.request('/api/jobs/missing');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'no such job' });
  });

  it('returns 502 with a JSON error when Studio is unreachable', async () => {
    const { app } = setup(() => {
      throw new TypeError('fetch failed');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await app.request('/api/state');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Studio is unreachable' });
    expect(log).toHaveBeenCalledOnce();
  });

  it('neither logs nor answers 502 when the client aborted', async () => {
    const { app } = setup(() => {
      throw new DOMException('aborted', 'AbortError');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await app.request('/api/events', { signal: AbortSignal.abort() });
    expect(res.status).not.toBe(502);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('/health', () => {
  it('reports the Studio version when Studio answers', async () => {
    const { app } = setup(() => Response.json({ version: '4.4.1', platform: 'spark', platform_label: 'DGX' }));
    const body = await (await app.request('/health')).json();
    expect(body).toEqual({ version: '0.0.0', studio: { reachable: true, version: '4.4.1' } });
  });

  it('reports a non-OK Studio status', async () => {
    const { app } = setup(() => new Response('boom', { status: 500 }));
    const body = await (await app.request('/health')).json();
    expect(body).toEqual({ version: '0.0.0', studio: { reachable: false, error: 'Studio answered 500' } });
  });

  it('reports an unreachable Studio', async () => {
    const { app } = setup(() => {
      throw new TypeError('fetch failed');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ studio: { reachable: false } });
  });
});
