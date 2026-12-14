import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLatentStore } from './store';

describe('createLatentStore', () => {
  const temps: string[] = [];
  afterEach(async () => {
    await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const makeDir = async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-latents-'));
    temps.push(dir);
    return dir;
  };

  it('refuses new drafts when free disk is below the safety floor', async () => {
    const dir = await makeDir();
    const store = createLatentStore({
      dir,
      capBytes: 200 * 1024 ** 2,
      diskFloorBytes: 10 * 1024 ** 3,
      freeBytes: async () => 5 * 1024 ** 3,
    });
    const res = await store.prepare('draft-1');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(507);
  });

  it('prepares, measures, prunes, and removes latent bundles', async () => {
    const dir = await makeDir();
    const store = createLatentStore({
      dir,
      capBytes: 200 * 1024 ** 2,
      freeBytes: async () => 50 * 1024 ** 3,
    });
    const prepared = await store.prepare('draft-1');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    await writeFile(prepared.file, Buffer.alloc(4096));
    expect(await store.sizeOf('draft-1')).toBe(4096);
    const usage = await store.usage();
    expect(usage.usedBytes).toBe(4096);
    expect(usage.sessions).toBe(1);

    const removed = await store.prune(new Set());
    expect(removed).toEqual(['draft-1']);
    expect(await store.sizeOf('draft-1')).toBe(0);
  });

  it('evicts oldest unprotected drafts when exceeding capBytes', async () => {
    const dir = await makeDir();
    // Cap smaller than ESTIMATED_DRAFT_BYTES (32 MB) + 1 byte so existing unprotected drafts get evicted.
    const store = createLatentStore({
      dir,
      capBytes: 32 * 1024 ** 2,
      freeBytes: async () => 50 * 1024 ** 3,
    });
    const first = await store.prepare('draft-old');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await writeFile(first.file, Buffer.alloc(1024));

    const second = await store.prepare('draft-new');
    expect(second.ok).toBe(true);
    expect(await store.sizeOf('draft-old')).toBe(0);
  });
});
