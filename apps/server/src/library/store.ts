import { idSchema } from '@spark-flow/core';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';

type Stored = { id: string; rev: number; updatedAt: string };
export type EntryReplaced<T> = { ok: true; entry: T } | { ok: false; reason: 'missing' } | { ok: false; reason: 'conflict'; current: T };

export type EntryStore<T extends Stored> = {
  // Most recently changed first.
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  create(fields: Omit<T, keyof Stored>): Promise<T>;
  // A save naming an older rev than the stored one is a conflict, as for flows.
  replace(id: string, entry: T): Promise<EntryReplaced<T>>;
  remove(id: string): Promise<boolean>;
};

const now = () => new Date().toISOString();
const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// Library entries (characters, places) as one JSON file each in `<dataDir>/<folder>`, as flows are kept: only a
// safe id maps to a file, every write to one entry runs under its lock, and a write goes through a temp file renamed
// into place, so a reader sees the old file or the new one.
export function createEntryStore<T extends Stored>(dataDir: string, folder: string, schema: z.ZodType<T>): EntryStore<T> {
  const dir = path.resolve(dataDir, folder);
  const locks = new Map<string, Promise<unknown>>();
  const ready = readdir(dir)
    .then((names) => Promise.all(names.filter((name) => name.endsWith('.tmp')).map((name) => rm(path.join(dir, name), { force: true }))))
    .then(
      () => undefined,
      (error: unknown) => {
        if (!isMissing(error)) console.error(`[${folder}] removing leftover temp files failed:`, error);
      },
    );

  const fileOf = (id: string) => (idSchema.safeParse(id).success ? path.join(dir, `${id}.json`) : null);

  function locked<R>(id: string, task: () => Promise<R>): Promise<R> {
    const result = (locks.get(id) ?? Promise.resolve()).then(task);
    const tail = result.catch(() => undefined);
    locks.set(id, tail);
    void tail.then(() => locks.get(id) === tail && locks.delete(id));
    return result;
  }

  async function read(file: string, id: string): Promise<T | null> {
    try {
      const entry = schema.parse(JSON.parse(await readFile(file, 'utf8')));
      return entry.id === id ? entry : null;
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async function write(file: string, entry: T): Promise<T> {
    const valid = schema.parse(entry);
    await mkdir(dir, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, `${JSON.stringify(valid, null, 2)}\n`);
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return valid;
  }

  const withFile = async <R>(id: string, missing: R, task: (file: string) => Promise<R>): Promise<R> => {
    await ready;
    const file = fileOf(id);
    return file === null ? missing : locked(id, () => task(file));
  };

  return {
    async list() {
      await ready;
      const names = await readdir(dir).catch((error: unknown) => {
        if (isMissing(error)) return [];
        throw error;
      });
      const entries = await Promise.all(
        names
          .filter((name) => name.endsWith('.json'))
          .map(async (name) => {
            const id = name.slice(0, -'.json'.length);
            const file = fileOf(id);
            return file === null
              ? null
              : read(file, id).catch((error: unknown) => {
                  console.error(`[${folder}] skipping unreadable ${name}:`, error);
                  return null;
                });
          }),
      );
      return entries.filter((entry) => entry !== null).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    get: (id) => withFile(id, null, (file) => read(file, id)),

    async create(fields) {
      const id = randomUUID();
      const created = await withFile(id, null, (file) => write(file, { ...fields, id, rev: 0, updatedAt: now() } as T));
      if (created === null) throw new Error(`generated an invalid id ${id}`);
      return created;
    },

    replace: (id, incoming) =>
      withFile<EntryReplaced<T>>(id, { ok: false, reason: 'missing' }, async (file) => {
        const stored = await read(file, id);
        if (stored === null) return { ok: false, reason: 'missing' };
        if (incoming.rev !== stored.rev) return { ok: false, reason: 'conflict', current: stored };
        return { ok: true, entry: await write(file, { ...incoming, id, rev: stored.rev + 1, updatedAt: now() }) };
      }),

    remove: (id) =>
      withFile(id, false, async (file) => {
        try {
          await rm(file);
          return true;
        } catch (error) {
          if (isMissing(error)) return false;
          throw error;
        }
      }),
  };
}
