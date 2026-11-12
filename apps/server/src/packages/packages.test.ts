import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { ModelPackage, PackageFile } from './catalogue';
import { createPackages, spareBytes } from './installer';
import { tokenStore } from './token';

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const bytes = (seed: number, length: number) => Buffer.from(Array.from({ length }, (_, i) => (i * 31 + seed) % 256));

type Blob = { repo: string; path: string; data: Buffer };

// Hugging Face as the installer sees it: the file list at a revision, `resolve` redirecting to another host (the CDN)
// that serves ranges. `gated` repos refuse without the right token; `drop` cuts a file's first answer half way;
// `hang` never ends a file's answer; `corrupt` serves other bytes than listed; `busy` answers a file with these
// statuses first.
function fakeHub(blobs: Blob[], gated: Record<string, string> = {}) {
  const seen: { host: string; path: string; auth: string | null; range: string | null }[] = [];
  const opts = { drop: new Set<string>(), hang: new Set<string>(), corrupt: new Set<string>(), listedSha: new Map<string, string>(), busy: new Map<string, number[]>() };
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    seen.push({ host: url.host, path: url.pathname, auth: headers.get('authorization'), range: headers.get('range') });
    if (url.host === 'hf.test') {
      const meta = /^\/api\/models\/(.+)\/revision\/rev1$/.exec(url.pathname);
      if (meta !== null) {
        const siblings = blobs.filter((one) => one.repo === meta[1]).map((one) => ({ rfilename: one.path, size: one.data.length, lfs: { sha256: opts.listedSha.get(one.path) ?? sha(one.data) } }));
        return Response.json({ sha: 'rev1', siblings });
      }
      const file = blobs.find((one) => url.pathname === `/${one.repo}/resolve/rev1/${one.path}`);
      if (file === undefined) return new Response('no', { status: 404 });
      const want = gated[file.repo];
      if (want !== undefined && headers.get('authorization') === null) return new Response('auth', { status: 401 });
      if (want !== undefined && headers.get('authorization') !== `Bearer ${want}`) return new Response('licence', { status: 403 });
      return new Response(null, { status: 302, headers: { location: `http://cdn.test/blob/${encodeURIComponent(`${file.repo}/${file.path}`)}?signed=1` } });
    }
    const file = blobs.find((one) => url.pathname === `/blob/${encodeURIComponent(`${one.repo}/${one.path}`)}`);
    if (file === undefined) return new Response('no', { status: 404 });
    const busy = opts.busy.get(file.path)?.shift();
    if (busy !== undefined) return new Response('busy', { status: busy });
    const data = opts.corrupt.has(file.path) ? Buffer.from(file.data).fill(7) : file.data;
    const from = Number(/^bytes=(\d+)-$/.exec(headers.get('range') ?? '')?.[1] ?? 0);
    const rest = data.subarray(from);
    const half = Math.floor(rest.length / 2);
    const once = opts.drop.delete(file.path);
    const hang = opts.hang.has(file.path);
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        pulls += 1;
        if (pulls === 1) return controller.enqueue(new Uint8Array(once || hang ? rest.subarray(0, half) : rest));
        // The first half is written before the connection drops.
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (once) controller.error(new Error('connection reset'));
        else if (!hang) controller.close();
        else await new Promise(() => undefined);
      },
    });
    init?.signal?.addEventListener('abort', () => body.cancel().catch(() => undefined));
    return from > 0 ? new Response(body, { status: 206, headers: { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` } }) : new Response(body, { status: 200 });
  };
  return { fetchFn: fetchFn as typeof fetch, seen, opts };
}

const fileOf = (role: PackageFile['role'], kind: PackageFile['kind'], blob: Blob): PackageFile => ({ role, kind, repo: blob.repo, revision: 'rev1', path: blob.path, size: blob.data.length, sha256: sha(blob.data) });

const dit = { repo: 'open/ltx', path: 'distilled/dit.gguf', data: bytes(1, 5000) };
const te = { repo: 'mirror/ltx', path: 'text_encoders/te.safetensors', data: bytes(2, 3000) };
const vv = { repo: 'mirror/ltx', path: 'vae/video.safetensors', data: bytes(3, 800) };
const av = { repo: 'mirror/ltx', path: 'vae/audio.safetensors', data: bytes(4, 600) };
const gatedTe = { repo: 'gated/ltx', path: 'text_encoders/te.safetensors', data: bytes(5, 3001) };
const blobs = [dit, te, vv, av, gatedTe];

const community: ModelPackage = {
  id: 'ltx25-community',
  label: 'Community',
  family: 'ltx25',
  variant: 'community',
  needsToken: false,
  licence: 'L',
  repo: dit.repo,
  files: [fileOf('unet_name', 'diffusion_models', dit), fileOf('clip_name', 'text_encoders', te), fileOf('video_vae_name', 'vae', vv), fileOf('audio_vae_name', 'vae', av)],
};
const official: ModelPackage = { ...community, id: 'ltx25-official', label: 'Official', variant: 'official', needsToken: true, repo: gatedTe.repo, files: [fileOf('clip_name', 'text_encoders', gatedTe)] };
let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  dirs = [];
});

// `wait`: the disk-space check waits for it (an install's checks take a while); `busyFor`: the engine check waits so.
async function setup(options: { free?: number; busy?: string | null; wait?: Promise<void>; busyFor?: number } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'packages-'));
  dirs.push(dataDir);
  const byHand = join(dataDir, 'by-hand');
  for (const file of community.files) {
    await mkdir(join(byHand, file.kind), { recursive: true });
    await writeFile(join(byHand, file.kind, `hand-${file.role}.safetensors`), blobs.find((one) => one.path === file.path)?.data ?? '');
  }
  const uncensored: ModelPackage = {
    ...community,
    id: 'ltx25-uncensored',
    label: 'Uncensored',
    variant: 'uncensored',
    installedAt: byHand,
    files: community.files.map((file) => ({ ...file, path: `split/${file.kind}/hand-${file.role}.safetensors` })),
  };
  const hub = fakeHub(blobs, { [gatedTe.repo]: 'hf_goodtoken' });
  const tokens = tokenStore(dataDir);
  const state = { busy: options.busy ?? null };
  const modelsDir = join(dataDir, 'models');
  const packages = createPackages({
    modelsDir,
    hub: { baseUrl: 'http://hf.test', fetch: hub.fetchFn, pauseMs: 0 },
    tokens,
    engineBusy: async () => (await new Promise((resolve) => setTimeout(resolve, options.busyFor ?? 0)), state.busy),
    freeBytes: async () => (await options.wait, options.free ?? 10 * spareBytes),
    catalogue: [official, community, uncensored],
  });
  const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], packages: { packages, tokens } });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { package?: Record<string, unknown> } };
  };
  const list = async () => (await (await app.request('/app-api/packages')).json()) as Record<string, unknown>[];
  const one = async (id: string) => (await list()).find((pkg) => pkg['id'] === id);
  // Waits for the install in the background to end.
  const settled = async (id: string) => {
    for (let i = 0; i < 200 && (await one(id))?.['state'] === 'installing'; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return one(id);
  };
  return { dataDir, modelsDir, hub, packages, call, list, one, settled, state };
}

describe('model packages', () => {
  it('lists each package; the one installed by hand is installed and active', async () => {
    const { list } = await setup();
    expect(await list()).toEqual([
      { id: 'ltx25-official', label: 'Official', family: 'ltx25', variant: 'official', state: 'not-installed', sizeBytes: 3001, needsToken: true, licence: 'L', repo: 'gated/ltx', active: false },
      expect.objectContaining({ id: 'ltx25-community', state: 'not-installed', sizeBytes: 9400, active: false }),
      expect.objectContaining({ id: 'ltx25-uncensored', state: 'installed', active: true }),
    ]);
  });

  it('installs from the listed revision through the CDN, checks each file and names them by package for ComfyUI', async () => {
    const { call, settled, modelsDir, hub, packages } = await setup();
    const started = await call('POST', '/app-api/packages/ltx25-community/install');
    expect(started.status).toBe(202);
    expect(started.body.package).toMatchObject({ state: 'installing', downloaded: { total: 9400 } });
    expect(await settled('ltx25-community')).toMatchObject({ state: 'installed', active: false });
    expect(await readFile(join(modelsDir, 'ltx25-community/diffusion_models/dit.gguf'))).toEqual(dit.data);
    expect((await readdir(join(modelsDir, 'ltx25-community/vae'))).sort()).toEqual(['audio.safetensors', 'video.safetensors']);
    // The file lists first, one per repo; no token for an ungated package.
    expect(hub.seen.filter((one) => one.path.startsWith('/api/')).map((one) => one.path)).toEqual(['/api/models/open/ltx/revision/rev1', '/api/models/mirror/ltx/revision/rev1']);
    expect(hub.seen.every((one) => one.auth === null)).toBe(true);
    expect(hub.seen.filter((one) => one.host === 'cdn.test')).toHaveLength(4);

    expect((await call('POST', '/app-api/packages/ltx25-community/activate')).body.package).toMatchObject({ active: true });
    expect(await packages.models('ltx25')).toEqual({
      unet_name: 'ltx25-community/diffusion_models/dit.gguf',
      clip_name: 'ltx25-community/text_encoders/te.safetensors',
      video_vae_name: 'ltx25-community/vae/video.safetensors',
      audio_vae_name: 'ltx25-community/vae/audio.safetensors',
    });
    expect(await call('POST', '/app-api/packages/ltx25-community/install')).toMatchObject({ status: 409, body: { error: 'Community is already installed' } });
  });

  it('resumes a dropped download with a range', async () => {
    const { call, settled, hub, modelsDir } = await setup();
    hub.opts.drop.add(dit.path);
    await call('POST', '/app-api/packages/ltx25-community/install');
    expect(await settled('ltx25-community')).toMatchObject({ state: 'installed' });
    expect(hub.seen.filter((one) => one.host === 'cdn.test' && one.path.includes('dit.gguf')).map((one) => one.range)).toEqual([null, 'bytes=2500-']);
    expect(await readFile(join(modelsDir, 'ltx25-community/diffusion_models/dit.gguf'))).toEqual(dit.data);
  });

  it('fails on a sha256 mismatch and removes the bad file', async () => {
    const { call, settled, hub, modelsDir } = await setup();
    hub.opts.corrupt.add(vv.path);
    await call('POST', '/app-api/packages/ltx25-community/install');
    const ended = await settled('ltx25-community');
    expect(ended).toMatchObject({ state: 'failed', error: expect.stringContaining('vae/video.safetensors does not match its sha256') });
    expect(await readdir(join(modelsDir, 'ltx25-community/vae'))).toEqual([]);
  });

  it('fails before downloading when Hugging Face lists a file differently', async () => {
    const { call, settled, hub } = await setup();
    hub.opts.listedSha.set(te.path, 'f'.repeat(64));
    await call('POST', '/app-api/packages/ltx25-community/install');
    expect(await settled('ltx25-community')).toMatchObject({ state: 'failed', error: 'mirror/ltx lists text_encoders/te.safetensors with another size or sha256 than expected' });
    expect(hub.seen.some((one) => one.host === 'cdn.test')).toBe(false);
  });

  it('needs a token for a gated package, sends it to Hugging Face only, and says when the licence is not accepted', async () => {
    const { call, settled, hub } = await setup();
    expect(await call('POST', '/app-api/packages/ltx25-official/install')).toMatchObject({ status: 409, body: { error: expect.stringContaining('needs a Hugging Face token') } });
    await call('PUT', '/app-api/hf-token', { token: 'hf_othertoken' });
    await call('POST', '/app-api/packages/ltx25-official/install');
    expect(await settled('ltx25-official')).toMatchObject({ state: 'failed', error: expect.stringContaining('accept the licence at https://huggingface.co/gated/ltx') });
    await call('PUT', '/app-api/hf-token', { token: 'hf_goodtoken' });
    await call('POST', '/app-api/packages/ltx25-official/install');
    expect(await settled('ltx25-official')).toMatchObject({ state: 'installed' });
    expect(hub.seen.filter((one) => one.host === 'hf.test').at(-1)?.auth).toBe('Bearer hf_goodtoken');
    expect(hub.seen.filter((one) => one.host === 'cdn.test').every((one) => one.auth === null)).toBe(true);
  });

  it('installs one package at a time, cancels, and resumes what the cancelled one left', async () => {
    const { call, one, settled, hub } = await setup();
    hub.opts.hang.add(dit.path);
    await call('POST', '/app-api/packages/ltx25-community/install');
    for (let i = 0; i < 200 && ((await one('ltx25-community'))?.['downloaded'] as { done: number } | undefined)?.done !== 2500; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await call('POST', '/app-api/packages/ltx25-official/install')).toMatchObject({ status: 409, body: { error: 'Community is installing: one install at a time' } });
    const cancelled = await call('POST', '/app-api/packages/ltx25-community/cancel');
    expect(cancelled).toMatchObject({ status: 202, body: { package: { state: 'not-installed', downloaded: { done: 2500, total: 9400 } } } });
    expect((await call('POST', '/app-api/packages/ltx25-community/cancel')).status).toBe(409);
    hub.opts.hang.clear();
    await call('POST', '/app-api/packages/ltx25-community/install');
    expect(await settled('ltx25-community')).toMatchObject({ state: 'installed' });
    expect(hub.seen.filter((one) => one.host === 'cdn.test' && one.path.includes('dit.gguf')).map((one) => one.range)).toEqual([null, 'bytes=2500-']);
  });

  it('refuses an install the disk has no room for beside 20 GB to spare', async () => {
    const { call, hub } = await setup({ free: spareBytes + 9000 });
    expect(await call('POST', '/app-api/packages/ltx25-community/install')).toMatchObject({ status: 507, body: { error: expect.stringContaining('needs 0.0 GB more and 20.0 GB to spare') } });
    expect(hub.seen).toEqual([]);
  });

  it('deletes only an inactive package of ours while its engine is stopped', async () => {
    const { call, settled, modelsDir, state } = await setup();
    await call('POST', '/app-api/packages/ltx25-community/install');
    await settled('ltx25-community');
    expect(await call('DELETE', '/app-api/packages/ltx25-uncensored')).toMatchObject({ status: 409, body: { error: expect.stringContaining('remove it by hand') } });
    state.busy = 'LTX-2.5 is running: stop it first';
    expect(await call('DELETE', '/app-api/packages/ltx25-community')).toMatchObject({ status: 409, body: { error: 'LTX-2.5 is running: stop it first' } });
    expect(await call('POST', '/app-api/packages/ltx25-community/activate')).toMatchObject({ status: 409, body: { error: 'LTX-2.5 is running: stop it first' } });
    state.busy = null;
    await call('POST', '/app-api/packages/ltx25-community/activate');
    expect(await call('DELETE', '/app-api/packages/ltx25-community')).toMatchObject({ status: 409, body: { error: expect.stringContaining('the variant in use') } });
    await call('POST', '/app-api/packages/ltx25-uncensored/activate');
    expect(await call('DELETE', '/app-api/packages/ltx25-community')).toMatchObject({ status: 202, body: { package: { state: 'not-installed' } } });
    await expect(stat(join(modelsDir, 'ltx25-community'))).rejects.toThrow();
    expect(await call('POST', '/app-api/packages/ltx25-community/activate')).toMatchObject({ status: 409, body: { error: 'Community is not installed' } });
    expect((await call('POST', '/app-api/packages/nope/install')).status).toBe(404);
  });

  it('at start keeps unfinished downloads to resume, removes those of packages no longer offered, and writes the extra model paths file', async () => {
    const { packages, modelsDir, one, call, settled, hub } = await setup();
    await mkdir(join(modelsDir, 'ltx25-community/diffusion_models'), { recursive: true });
    await writeFile(join(modelsDir, 'ltx25-community/diffusion_models/.dit.gguf.part'), dit.data.subarray(0, 1000));
    await mkdir(join(modelsDir, 'ltx25-gone/vae'), { recursive: true });
    await writeFile(join(modelsDir, 'ltx25-gone/vae/.old.safetensors.part'), 'half');
    await packages.prepare();
    expect(await readdir(join(modelsDir, 'ltx25-gone/vae'))).toEqual([]);
    expect(await one('ltx25-community')).toMatchObject({ state: 'not-installed', downloaded: { done: 1000, total: 9400 } });
    const yaml = await readFile(join(modelsDir, 'extra_model_paths.yaml'), 'utf8');
    expect(yaml).toContain(`spark_flow_packages:\n  base_path: ${JSON.stringify(modelsDir)}\n  diffusion_models: .\n  text_encoders: .\n  vae: .\n`);
    await call('POST', '/app-api/packages/ltx25-community/install');
    expect(await settled('ltx25-community')).toMatchObject({ state: 'installed' });
    expect(hub.seen.find((one) => one.host === 'cdn.test' && one.path.includes('dit.gguf'))?.range).toBe('bytes=1000-');
  });

  it('tries again after a 429 or a 5xx, and gives up on a refusal', async () => {
    const { call, settled, hub } = await setup();
    hub.opts.busy.set(dit.path, [503, 429]);
    hub.opts.busy.set(te.path, [404]);
    await call('POST', '/app-api/packages/ltx25-community/install');
    expect(await settled('ltx25-community')).toMatchObject({ state: 'failed', error: 'Hugging Face has no text_encoders/te.safetensors (404)' });
    expect(hub.seen.filter((one) => one.host === 'cdn.test' && one.path.includes('dit.gguf'))).toHaveLength(3);
    expect(hub.seen.filter((one) => one.host === 'cdn.test' && one.path.includes('te.safetensors'))).toHaveLength(1);
  });

  it('runs on the default variant when active.json cannot be read', async () => {
    const { modelsDir, one, packages } = await setup();
    await mkdir(modelsDir, { recursive: true });
    for (const text of ['', '{"ltx25":', '["x"]']) {
      await writeFile(join(modelsDir, 'active.json'), text);
      expect(await one('ltx25-uncensored')).toMatchObject({ active: true });
      expect((await packages.models('ltx25'))?.unet_name).toBe('hand-unet_name.safetensors');
    }
  });

  it('cancels an install still in its checks: nothing is downloaded', async () => {
    let open = () => {};
    const { call, one, hub } = await setup({ wait: new Promise<void>((resolve) => (open = resolve)) });
    const started = call('POST', '/app-api/packages/ltx25-community/install');
    for (let i = 0; i < 100 && (await one('ltx25-community'))?.['state'] !== 'installing'; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
    const cancelled = call('POST', '/app-api/packages/ltx25-community/cancel');
    open();
    expect(await cancelled).toMatchObject({ status: 202, body: { package: { state: 'not-installed' } } });
    expect(await started).toMatchObject({ status: 202, body: { package: { state: 'not-installed' } } });
    expect(hub.seen).toEqual([]);
  });

  it('lets a delete finish before an install that came after it starts', async () => {
    const { call, settled, packages, modelsDir } = await setup({ busyFor: 30 });
    await mkdir(join(modelsDir, 'ltx25-community/vae'), { recursive: true });
    await writeFile(join(modelsDir, 'ltx25-community/vae/.video.safetensors.part'), vv.data.subarray(0, 100));
    const [removed, installed] = await Promise.all([packages.remove('ltx25-community'), call('POST', '/app-api/packages/ltx25-community/install')]);
    expect([removed.status, installed.status]).toEqual([202, 202]);
    expect(await settled('ltx25-community')).toMatchObject({ state: 'installed' });
    expect(await readFile(join(modelsDir, 'ltx25-community/vae/video.safetensors'))).toEqual(vv.data);
  });
});

describe('Hugging Face token', () => {
  it('is stored with mode 0600 and never sent back', async () => {
    const { call, dataDir } = await setup();
    expect(await call('GET', '/app-api/hf-token')).toEqual({ status: 200, body: { set: false } });
    // A stopped write's leftover, readable by others, is not reused.
    await writeFile(join(dataDir, 'hf-token.part'), 'old', { mode: 0o644 });
    expect(await call('PUT', '/app-api/hf-token', { token: 'hf_secret123' })).toEqual({ status: 200, body: { set: true } });
    expect((await stat(join(dataDir, 'hf-token'))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dataDir, 'hf-token'), 'utf8')).toBe('hf_secret123');
    const shown = await call('GET', '/app-api/hf-token');
    expect(shown).toEqual({ status: 200, body: { set: true } });
    const refused = await call('PUT', '/app-api/hf-token', { token: 'hf_bad token!' });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).not.toContain('hf_bad');
    expect((await call('PUT', '/app-api/hf-token', { token: 'x'.repeat(2000) })).status).toBe(413);
    expect(await call('DELETE', '/app-api/hf-token')).toEqual({ status: 200, body: { set: false } });
    expect(await call('GET', '/app-api/hf-token')).toEqual({ status: 200, body: { set: false } });
  });
});
