import { serve } from '@hono/node-server';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';

let webDir = '';
const page = '<!doctype html><title>Spark Flow</title>';

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'spark-flow-web-'));
  webDir = path.join(base, 'dist');
  await mkdir(path.join(webDir, 'assets'), { recursive: true });
  await writeFile(path.join(webDir, 'index.html'), page);
  await writeFile(path.join(webDir, 'assets', 'index-abc123.js'), 'console.info(1)');
  await writeFile(path.join(webDir, 'icon.svg'), '<svg/>');
  await writeFile(path.join(base, 'secret.txt'), 'secret');
  await mkdir(path.join(base, 'outside'));
  await writeFile(path.join(base, 'outside', 'x.js'), 'secret');
  await writeFile(path.join(webDir, '.env'), 'secret');
  await mkdir(path.join(webDir, '.git'));
  await writeFile(path.join(webDir, '.git', 'config'), 'secret');
  await symlink(path.join(base, 'secret.txt'), path.join(webDir, 'link.txt'));
  await symlink(path.join(base, 'outside'), path.join(webDir, 'assets', 'linked'));
  await symlink(path.join(webDir, 'icon.svg'), path.join(webDir, 'inner.svg'));
});

// A real socket, so the path reaches the server as it was sent: `app.request` resolves `..` before the app sees it.
async function rawGets(paths: string[]): Promise<{ path: string; status: number; body: string }[]> {
  const server = serve({ fetch: appOf().fetch, port: 0, hostname: '127.0.0.1' }) as Server;
  await new Promise((done) => server.once('listening', done));
  const { port } = server.address() as AddressInfo;
  try {
    return await Promise.all(
      paths.map(
        (raw) =>
          new Promise<{ path: string; status: number; body: string }>((resolve, reject) => {
            get({ host: '127.0.0.1', port, path: raw, headers: { host: 'localhost' } }, (res) => {
              let body = '';
              res.on('data', (chunk: Buffer) => (body += chunk.toString()));
              res.on('end', () => resolve({ path: raw, status: res.statusCode ?? 0, body }));
            }).on('error', reject);
          }),
      ),
    );
  } finally {
    server.close();
  }
}

const appOf = () =>
  createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost', 'gx10-spark'], webDir, fetch: async () => Response.json({ ok: true }) });

describe('serving the web build', () => {
  it('serves files with their type, hashed assets cached for good and the page never', async () => {
    const app = appOf();
    const js = await app.request('/assets/index-abc123.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toMatch(/^text\/javascript/);
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const icon = await app.request('/icon.svg');
    expect(icon.headers.get('content-type')).toMatch(/^image\/svg\+xml/);
    expect(icon.headers.get('cache-control')).toBe('no-cache');
    const root = await app.request('/');
    expect(root.headers.get('content-type')).toMatch(/^text\/html/);
    expect(root.headers.get('cache-control')).toBe('no-cache');
    expect(await root.text()).toBe(page);
  });

  it("answers the app's routes with index.html, and a missing file with 404", async () => {
    const app = appOf();
    for (const route of ['/flows', '/flows/13f6dba0-7f53-4f06-bcac-a5c5603f1698', '/status', '/no/such/page']) {
      const res = await app.request(route);
      expect(res.status, route).toBe(200);
      expect(await res.text()).toBe(page);
    }
    for (const missing of ['/assets/gone.js', '/assets/gone', '/favicon.ico', '/flows/x.png']) {
      const res = await app.request(missing);
      expect(res.status, missing).toBe(404);
      expect(res.headers.get('content-type'), missing).toMatch(/^application\/json/);
    }
    expect((await app.request('/', { method: 'HEAD' })).status).toBe(200);
    expect((await app.request('/flows', { method: 'POST' })).status).toBe(404);
  });

  it('never answers the API paths with the page', async () => {
    const app = appOf();
    for (const route of ['/api/admin', '/app-api/nothing', '/health/x']) {
      const res = await app.request(route);
      expect(res.status, route).toBe(404);
      expect(await res.text(), route).not.toContain('Spark Flow');
    }
    expect(await (await app.request('/api/state')).json()).toEqual({ ok: true });
  });

  it('reads nothing outside the build folder, nor a hidden file, nor through a symlink out of it, over a socket', async () => {
    const answers = await rawGets([
      '/../secret.txt',
      '/assets/../../secret.txt',
      '/%2e%2e/secret.txt',
      '/assets/..%2f..%2fsecret.txt',
      '/..%5csecret.txt',
      '//secret.txt',
      '/.env',
      '/.git/config',
      '/assets/.hidden/x',
      '/link.txt',
      '/assets/linked/x.js',
    ]);
    for (const { path: raw, body } of answers) expect(body, raw).not.toContain('secret');
    const status = Object.fromEntries(answers.map((one) => [one.path, one.status]));
    expect([status['/.env'], status['/.git/config'], status['/link.txt'], status['/assets/linked/x.js']]).toEqual([404, 404, 404, 404]);
    // A symlink that stays inside is followed.
    expect((await rawGets(['/inner.svg']))[0]).toMatchObject({ status: 200, body: '<svg/>' });
  });

  it('stays behind the request guard', async () => {
    const app = appOf();
    expect((await app.request('/', { headers: { host: 'evil.test:7880' } })).status).toBe(403);
    expect((await app.request('/', { headers: { host: 'gx10-spark:7880' } })).status).toBe(200);
  });

  it('refuses a folder without index.html', () => {
    expect(() => createApp({ studioUrl: 'http://studio.test', allowedHosts: [], webDir: tmpdir() })).toThrow(/has no index.html/);
  });
});
