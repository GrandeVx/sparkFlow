import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import type { PackageFile } from './catalogue';

export const hfBaseUrl = 'https://huggingface.co';

export type Hub = {
  // `https://huggingface.co`, or a fake one in tests. The token goes to this host only, never to where it redirects.
  baseUrl: string;
  fetch: typeof fetch;
  // The first pause before a download is tried again; it doubles each time. 2 s unless said.
  pauseMs?: number;
};

// Hugging Face's refusal, in words a page can show; never the token. Trying again does not help.
export class HubError extends Error {}
// An answer worth trying again (429, 5xx), after a pause.
class BusyError extends Error {}

const maxRedirects = 5;
const metaTimeoutMs = 30_000;
// A download that receives nothing this long has stalled.
const stallMs = 2 * 60_000;
const attempts = 6;

function refused(status: number, what: string, repo: string): Error {
  if (status === 429 || status >= 500) return new BusyError(`Hugging Face answered ${status} for ${what}`);
  if (status === 401) return new HubError(`Hugging Face refused ${what} (401): set a valid token, of an account that accepted ${repo}'s licence`);
  if (status === 403) return new HubError(`Hugging Face refused ${what} (403): accept the licence at https://huggingface.co/${repo} with the token's account`);
  if (status === 404) return new HubError(`Hugging Face has no ${what} (404)`);
  return new HubError(`Hugging Face answered ${status} for ${what}`);
}

// GET with redirects followed by hand: the token is sent to the hub's own host only; redirects stay on http(s), and on
// https when the hub is.
async function hubGet(hub: Hub, url: string, init: { token?: string | undefined; headers?: Record<string, string>; signal: AbortSignal }): Promise<Response> {
  const home = new URL(hub.baseUrl);
  let at = new URL(url);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const auth = init.token !== undefined && at.host === home.host ? { authorization: `Bearer ${init.token}` } : {};
    const res = await hub.fetch(at, { headers: { ...init.headers, ...auth }, redirect: 'manual', signal: init.signal });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || location === null) return res;
    await res.body?.cancel().catch(() => undefined);
    const next = new URL(location, at);
    if (next.protocol !== 'https:' && next.protocol !== home.protocol) throw new HubError(`Hugging Face redirected to a ${next.protocol} URL`);
    at = next;
  }
  throw new HubError(`Hugging Face redirected more than ${maxRedirects} times`);
}

const metaSchema = z.looseObject({
  siblings: z.array(z.looseObject({ rfilename: z.string(), size: z.number().optional(), lfs: z.looseObject({ sha256: z.string() }).optional() })),
});

// Checks that Hugging Face still lists `files` (all of one repo and revision) with the size and sha256 we expect.
export async function checkListed(hub: Hub, files: readonly PackageFile[], token: string | undefined, signal: AbortSignal): Promise<void> {
  const first = files[0];
  if (first === undefined) return;
  const url = `${hub.baseUrl}/api/models/${first.repo}/revision/${first.revision}?blobs=true`;
  const res = await hubGet(hub, url, { token, signal: AbortSignal.any([signal, AbortSignal.timeout(metaTimeoutMs)]) });
  if (!res.ok) throw refused(res.status, `the file list of ${first.repo}`, first.repo);
  const listed = metaSchema.safeParse(await res.json().catch(() => null));
  if (!listed.success) throw new HubError(`Hugging Face sent a file list of ${first.repo} we cannot read`);
  for (const file of files) {
    const one = listed.data.siblings.find((sibling) => sibling.rfilename === file.path);
    if (one === undefined) throw new HubError(`${first.repo} no longer has ${file.path}`);
    if (one.size !== file.size || one.lfs?.sha256 !== file.sha256) throw new HubError(`${first.repo} lists ${file.path} with another size or sha256 than expected`);
  }
}

const sizeOf = (file: string) => stat(file).then((one) => one.size, () => 0);

async function sha256Of(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash, { signal });
  return hash.digest('hex');
}

// One request for the rest of `part`: appends from where it is (Range), or writes it again when the server ignores
// the range.
async function fetchRest(hub: Hub, file: PackageFile, part: string, token: string | undefined, signal: AbortSignal) {
  // A part longer than the file is not one of its beginnings.
  if ((await sizeOf(part)) > file.size) await rm(part, { force: true });
  const have = await sizeOf(part);
  if (have === file.size) return;
  const url = `${hub.baseUrl}/${file.repo}/resolve/${file.revision}/${file.path.split('/').map(encodeURIComponent).join('/')}`;
  const stalled = new AbortController();
  const within = AbortSignal.any([signal, stalled.signal]);
  const res = await hubGet(hub, url, { token, headers: have > 0 ? { range: `bytes=${have}-` } : {}, signal: within });
  const resumed = res.status === 206 && (res.headers.get('content-range') ?? '').startsWith(`bytes ${have}-`);
  if (!(res.ok && (res.status === 200 || resumed)) || res.body === null) {
    await res.body?.cancel().catch(() => undefined);
    throw refused(res.status, file.path, file.repo);
  }
  let bytes = resumed ? have : 0;
  let timer = setTimeout(() => stalled.abort(), stallMs);
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), stallMs);
      done(bytes > file.size ? new HubError(`${file.path} is larger than ${file.size} bytes`) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), counted, createWriteStream(part, { flags: resumed ? 'a' : 'w' }), { signal: within });
  } finally {
    clearTimeout(timer);
  }
}

// Downloads `file` to `dest` through `<dest dir>/.<name>.part`, resuming what an earlier attempt left; checks its size
// and sha256 before it takes the final name. A network error is retried from where it stopped; a refusal is not.
export async function downloadFile(
  hub: Hub,
  file: PackageFile,
  paths: { dest: string; part: string },
  token: string | undefined,
  signal: AbortSignal,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fetchRest(hub, file, paths.part, token, signal);
      break;
    } catch (error) {
      if (signal.aborted || error instanceof HubError || attempt >= attempts) throw error;
      console.warn(`[packages] ${file.path}: attempt ${attempt} stopped (${error instanceof Error ? error.message : String(error)}); resuming`);
      await sleep((hub.pauseMs ?? 2000) * 2 ** (attempt - 1), undefined, { signal });
    }
  }
  const size = await sizeOf(paths.part);
  if (size !== file.size) throw new HubError(`${file.path} came to ${size} bytes, not ${file.size}`);
  const sha = await sha256Of(paths.part, signal);
  if (sha !== file.sha256) {
    await rm(paths.part, { force: true });
    throw new HubError(`${file.path} does not match its sha256 (got ${sha}); it was removed`);
  }
  await rename(paths.part, paths.dest);
}
