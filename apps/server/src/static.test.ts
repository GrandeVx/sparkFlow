import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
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
});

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

  it('reads nothing outside the build folder', async () => {
    const app = appOf();
    for (const route of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt', '//secret.txt']) {
      const res = await app.request(route);
      expect(await res.text(), route).not.toContain('secret');
    }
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
