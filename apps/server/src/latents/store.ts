import { idSchema, type TelaLatentUsage } from '@spark-flow/core';
import { mkdir, readdir, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';

// Hard safety floor for DGX Spark NVMe: refuse new draft latents if free disk drops below 10 GB.
export const LATENT_DISK_FLOOR_BYTES = 10 * 1024 ** 3;
// Estimated maximum size of a single x0 latent bundle (~15 MB at 1280x768 124f).
const ESTIMATED_DRAFT_BYTES = 32 * 1024 ** 2;

export type LatentStore = {
  dir: string;
  capBytes: number;
  // Returns the safe x0.safetensors path for `draftId`, creating its parent directory.
  prepare(draftId: string, protectedIds?: ReadonlySet<string>): Promise<{ ok: true; file: string } | { ok: false; status: 507; error: string }>;
  // Returns the safe x0.safetensors path without creating it, or null if `draftId` is invalid.
  fileOf(draftId: string): string | null;
  // Byte size of the stored x0.safetensors, or 0 if absent.
  sizeOf(draftId: string): Promise<number>;
  // Deletes `<dir>/<draftId>/` immediately.
  remove(draftId: string): Promise<void>;
  // Current cache usage and host free disk.
  usage(): Promise<TelaLatentUsage>;
  // Removes directories not in `keepIds`. Returns removed draft IDs.
  prune(keepIds: ReadonlySet<string>): Promise<string[]>;
};

type Options = {
  dir: string;
  capBytes: number;
  diskFloorBytes?: number;
  freeBytes?: (dir: string) => Promise<number>;
};

const defaultFreeBytes = async (dir: string) => {
  await mkdir(dir, { recursive: true });
  const fs = await statfs(dir);
  return fs.bavail * fs.bsize;
};

async function dirSizeAndMtime(folder: string): Promise<{ bytes: number; mtimeMs: number }> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    let bytes = 0;
    let mtimeMs = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const s = await stat(path.join(folder, entry.name)).catch(() => null);
      if (s === null) continue;
      bytes += s.size;
      if (s.mtimeMs > mtimeMs) mtimeMs = s.mtimeMs;
    }
    if (mtimeMs === 0) {
      const ds = await stat(folder).catch(() => null);
      mtimeMs = ds?.mtimeMs ?? 0;
    }
    return { bytes, mtimeMs };
  } catch {
    return { bytes: 0, mtimeMs: 0 };
  }
}

export function createLatentStore({ dir, capBytes, diskFloorBytes = LATENT_DISK_FLOOR_BYTES, freeBytes = defaultFreeBytes }: Options): LatentStore {
  const root = path.resolve(dir);

  function folderOf(draftId: string): string | null {
    if (!idSchema.safeParse(draftId).success) return null;
    const folder = path.join(root, draftId);
    return path.dirname(folder) === root ? folder : null;
  }

  function fileOf(draftId: string): string | null {
    const folder = folderOf(draftId);
    return folder === null ? null : path.join(folder, 'x0.safetensors');
  }

  async function listSessions(): Promise<{ id: string; folder: string; bytes: number; mtimeMs: number }[]> {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const out: { id: string; folder: string; bytes: number; mtimeMs: number }[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const folder = path.join(root, entry.name);
      const { bytes, mtimeMs } = await dirSizeAndMtime(folder);
      out.push({ id: entry.name, folder, bytes, mtimeMs });
    }
    return out;
  }

  async function evictIfNeeded(protectedIds: ReadonlySet<string>): Promise<void> {
    const sessions = await listSessions();
    let used = sessions.reduce((sum, s) => sum + s.bytes, 0);
    if (used + ESTIMATED_DRAFT_BYTES <= capBytes) return;
    // Evict oldest unprotected sessions first (LRU).
    const candidates = sessions.filter((s) => !protectedIds.has(s.id)).toSorted((a, b) => a.mtimeMs - b.mtimeMs);
    for (const candidate of candidates) {
      if (used + ESTIMATED_DRAFT_BYTES <= capBytes) break;
      await rm(candidate.folder, { recursive: true, force: true });
      used -= candidate.bytes;
    }
  }

  return {
    dir: root,
    capBytes,

    async prepare(draftId, protectedIds = new Set()) {
      const folder = folderOf(draftId);
      const file = fileOf(draftId);
      if (folder === null || file === null) {
        return { ok: false, status: 507, error: 'Invalid draft id' };
      }
      await mkdir(root, { recursive: true });
      const free = await freeBytes(root);
      if (free < diskFloorBytes) {
        const freeGb = (free / 1024 ** 3).toFixed(1);
        const floorGb = (diskFloorBytes / 1024 ** 3).toFixed(0);
        return { ok: false, status: 507, error: `Not enough free disk for draft latents (${freeGb} GB free; ${floorGb} GB safety floor)` };
      }
      await evictIfNeeded(new Set([...protectedIds, draftId]));
      await mkdir(folder, { recursive: true });
      return { ok: true, file };
    },

    fileOf,

    async sizeOf(draftId) {
      const file = fileOf(draftId);
      if (file === null) return 0;
      return stat(file).then((s) => s.size, () => 0);
    },

    async remove(draftId) {
      const folder = folderOf(draftId);
      if (folder === null) return;
      await rm(folder, { recursive: true, force: true });
    },

    async usage() {
      await mkdir(root, { recursive: true });
      const [sessions, freeDiskBytes] = await Promise.all([listSessions(), freeBytes(root).catch(() => 0)]);
      return {
        usedBytes: sessions.reduce((sum, s) => sum + s.bytes, 0),
        capBytes,
        freeDiskBytes,
        sessions: sessions.length,
      };
    },

    async prune(keepIds) {
      const sessions = await listSessions();
      const removed: string[] = [];
      for (const s of sessions) {
        if (keepIds.has(s.id)) continue;
        await rm(s.folder, { recursive: true, force: true });
        removed.push(s.id);
      }
      return removed;
    },
  };
}
