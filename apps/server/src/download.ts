import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

// Downloads the file at `path` in Studio's data folder (through `/files/`, as the page reads it) into `file`.
export type Download = (path: string, file: string, signal: AbortSignal) => Promise<void>;

// Studio answered, but not with the file: `status` is its answer (404 when it has no such file).
export class StudioFileError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const weight = (bytes: number) => (bytes >= 2 ** 30 ? `${Math.round(bytes / 2 ** 30)} GB` : `${Math.round(bytes / 2 ** 20)} MB`);

// Each download takes at most `timeoutMs` and `maxBytes`; past either it fails, leaving what it wrote to the caller.
export function studioDownload(studioUrl: string, fetchFn: typeof fetch, timeoutMs: number, maxBytes: number): Download {
  return async (path, file, signal) => {
    const url = `${studioUrl}/files/${path.split('/').map(encodeURIComponent).join('/')}`;
    const timer = AbortSignal.timeout(timeoutMs);
    const within = AbortSignal.any([signal, timer]);
    try {
      const res = await fetchFn(url, { redirect: 'manual', signal: within });
      if (!res.ok || res.body === null) throw new StudioFileError(`Studio answered ${res.status} for /files/${path}`, res.status);
      let bytes = 0;
      const capped = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length;
          done(bytes > maxBytes ? new Error(`/files/${path} is larger than ${weight(maxBytes)}`) : null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), capped, createWriteStream(file), { signal: within });
    } catch (error) {
      if (timer.aborted && !signal.aborted) throw new Error(`Downloading /files/${path} took longer than ${timeoutMs / 60_000} min`, { cause: error });
      throw error;
    }
  };
}
