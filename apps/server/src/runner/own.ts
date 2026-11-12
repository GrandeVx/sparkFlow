import { ownMediaName, type ResolvedEdge, type StudioRequest } from '@spark-flow/core';
import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StudioClient } from '../studio-client';

// Our own files (a mixed Composition, an engine's clip, a still taken from either) among what the edges give: Studio cannot read them where they are.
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
    return { type: name.endsWith('.png') ? 'image/png' : 'video/mp4', data: new Uint8Array(data).buffer };
  };
}
