import { ownMediaName, type ResolvedEdge, type StudioRequest } from '@spark-flow/core';
import { openAsBlob } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { studioDownload } from '../download';
import type { StudioClient } from '../studio-client';
import type { InputReader } from './ltx';

// Our own files (a mixed Composition, an engine's clip, a still taken from either, a part cut from a clip or a sound) among what the edges give: Studio cannot read them where they are.
export const ownPaths = (edges: readonly ResolvedEdge[]): string[] => [
  ...new Set(edges.flatMap((edge) => edge.assets).flatMap((asset) => (asset.type !== 'text' && ownMediaName(asset.path) !== null ? [asset.path] : []))),
];

// `value` with every string that is a key of `paths` replaced by its value, at any depth.
function swapped(value: unknown, paths: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return paths.get(value) ?? value;
  if (Array.isArray(value)) return value.map((one) => swapped(one, paths));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, swapped(one, paths)]));
  return value;
}

// `request` naming, wherever it names one of our own files, the copy of it in Studio.
export function withStudioPaths(request: StudioRequest, paths: ReadonlyMap<string, string>): StudioRequest {
  return paths.size === 0 ? request : { ...request, params: swapped(request.params, paths) as StudioRequest['params'] };
}

// Puts our own files in Studio's uploads, each once while the server runs, and resolves with the path of each there.
export function ownUploader(upload: StudioClient['upload'], mediaDir: string): (paths: readonly string[]) => Promise<Map<string, string>> {
  const uploaded = new Map<string, Promise<string>>();
  const once = (path: string, name: string) => {
    const kept = uploaded.get(path);
    if (kept !== undefined) return kept;
    const sent = openAsBlob(join(mediaDir, name)).then((file) => upload(file, name));
    // A failed upload is tried again on the next run.
    uploaded.set(path, sent);
    sent.catch(() => uploaded.delete(path));
    return sent;
  };
  return async (paths) =>
    new Map(
      await Promise.all(
        paths.flatMap((path) => {
          const name = ownMediaName(path);
          return name === null ? [] : [once(path, name).then((studioPath) => [path, studioPath] as const)];
        }),
      ),
    );
}

// Reads a file as `file` does, our own files from the media folder (a still an LLM is shown).
export function ownFile(file: StudioClient['file'], mediaDir: string): StudioClient['file'] {
  return async (path) => {
    const name = ownMediaName(path);
    if (name === null) return file(path);
    const data = await readFile(join(mediaDir, name));
    return { type: name.endsWith('.png') ? 'image/png' : name.endsWith('.wav') ? 'audio/wav' : 'video/mp4', data: new Uint8Array(data).buffer };
  };
}

// Reads an input for another service (a picture or a sound for a video engine): our own files from the media folder,
// any other through Studio's `/files/` as the mixer does, into a work folder under the media folder (a dot name,
// never served) that is removed once it is read. Each read takes at most `timeoutMs` and `maxBytes`.
export function inputReader(studioUrl: string, fetchFn: typeof fetch, mediaDir: string, timeoutMs = 2 * 60_000, maxBytes = 512 * 2 ** 20): InputReader {
  const download = studioDownload(studioUrl, fetchFn, timeoutMs, maxBytes);
  return async (path, signal) => {
    const own = ownMediaName(path);
    if (own !== null) return new Blob([new Uint8Array(await readFile(join(mediaDir, own)))]);
    await mkdir(mediaDir, { recursive: true });
    const work = await mkdtemp(join(mediaDir, '.input-'));
    try {
      const file = join(work, 'input');
      await download(path, file, signal);
      return new Blob([new Uint8Array(await readFile(file))]);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}
