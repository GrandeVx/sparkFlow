import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';

// A throwaway upstream on an ephemeral port, reached with the real fetch (undici).
const received: { headers: IncomingHttpHeaders; bytes: number }[] = [];
const upstream = createServer((req, res) => {
  if (req.url === '/api/state') {
    res.writeHead(302, { location: '/elsewhere' }).end();
    return;
  }
  let bytes = 0;
  req.on('data', (chunk: Buffer) => (bytes += chunk.length));
  req.on('end', () => {
    received.push({ headers: req.headers, bytes });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ bytes }));
  });
});

let studioUrl = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  studioUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});
afterAll(() => {
  upstream.close();
});

describe('proxy against a real upstream', () => {
  it('streams a large upload and drops Expect, credentials and forwarding headers', async () => {
    const app = createApp({ studioUrl, allowedHosts: ['localhost'] });
    const size = 2 * 1024 * 1024;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(size / 2));
        controller.enqueue(new Uint8Array(size / 2));
        controller.close();
      },
    });
    const res = await app.request('/api/upload', {
      method: 'POST',
      body,
      duplex: 'half',
      headers: {
        host: 'localhost:7880',
        'content-type': 'application/octet-stream',
        'content-length': String(size),
        expect: '100-continue',
        authorization: 'Bearer x',
        'x-forwarded-for': '1.2.3.4',
      },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bytes: size });
    const headers = received.at(-1)?.headers;
    expect(headers?.host).toBe(new URL(studioUrl).host);
    expect(headers?.['content-type']).toBe('application/octet-stream');
    expect(headers?.expect).toBeUndefined();
    expect(headers?.authorization).toBeUndefined();
    expect(headers?.['x-forwarded-for']).toBeUndefined();
  });

  it('returns Studio redirects instead of following them', async () => {
    const app = createApp({ studioUrl, allowedHosts: ['localhost'] });
    const res = await app.request('/api/state');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/elsewhere');
  });
});
