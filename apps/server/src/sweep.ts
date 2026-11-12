import { ownMediaNameSchema } from '@spark-flow/core';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

type SweepOptions = {
  // Everything our server keeps: flows, the library's flows and entries.
  dataDir: string;
  // `<dataDir>/media`: our own files.
  mediaDir: string;
  // `<dataDir>/thumbs`: thumbs of pictures, which name nothing (thumbs.ts prunes them).
  thumbsDir?: string;
  // On start, nothing is being made: half-made files (a mix's work folder, an engine's input being read or its `.part`)
  // go too.
  atStart?: boolean;
  // A file younger than this is left alone: a mix or a clip just made is recorded a moment after it is moved in.
  graceMs?: number;
};

// As core's ownMediaNameSchema, unanchored.
const ownPath = /@media\/([a-z0-9][a-z0-9-]{0,63}\.mp4|frame-[a-z0-9]{1,58}\.png|trim-[a-z0-9]{1,58}\.wav)/g;

// The own files named anywhere in what our server keeps, read as text, so a file named by any record (a generation,
// an Upload node, a mix's track, a duplicate's copy of either) is kept. A file being written (a flow's `.tmp`) counts.
async function namedFiles(dataDir: string, skipped: readonly string[]): Promise<Set<string>> {
  const entries = await readdir(dataDir, { recursive: true, withFileTypes: true });
  const texts = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((file) => !skipped.some((dir) => file === dir || file.startsWith(dir + sep)))
      .map((file) => readFile(file, 'utf8').catch(() => '')),
  );
  return new Set(texts.flatMap((text) => [...text.matchAll(ownPath)].map((match) => match[1] ?? '')));
}

// Removes our own files that nothing names, after a generation or a flow is deleted and on start. A stop in the
// middle of a mix leaves its work folder: the next start removes it.
export async function sweepMedia({ dataDir, mediaDir, thumbsDir, atStart = false, graceMs = 10 * 60_000 }: SweepOptions): Promise<string[]> {
  const media = resolve(mediaDir);
  const entries = await readdir(media, { withFileTypes: true }).catch(() => []);
  const named = await namedFiles(resolve(dataDir), [media, ...(thumbsDir === undefined ? [] : [resolve(thumbsDir)])]);
  const unused = await Promise.all(
    entries.map(async (entry) => {
      const file = join(media, entry.name);
      if (entry.name.startsWith('.')) return atStart && (entry.name.startsWith('.mix-') || entry.name.startsWith('.input-') || entry.name.endsWith('.part')) ? file : null;
      if (!entry.isFile() || !ownMediaNameSchema.safeParse(entry.name).success || named.has(entry.name)) return null;
      const made = await stat(file).then((info) => info.mtimeMs, () => Date.now());
      return Date.now() - made >= graceMs ? file : null;
    }),
  );
  const removed = unused.filter((file) => file !== null);
  await Promise.all(removed.map((file) => rm(file, { recursive: true, force: true })));
  return removed.map((file) => relative(media, file));
}
