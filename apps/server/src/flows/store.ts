import { flowSchema, idSchema, type Flow, type FlowNode, type MediaAsset } from '@spark-flow/core';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inFlight } from '../runner/results';

// `running`: a node has a job in flight or a "Run from here" runs; deleting the flow cancels them.
export type FlowSummary = { id: string; name: string; updatedAt: string; cover: MediaAsset | null; running: boolean };
// `dropped`: stored nodes with a job in flight that the write removed, whose Studio jobs should be cancelled.
export type Replaced =
  | { ok: true; flow: Flow; dropped: FlowNode[] }
  | { ok: false; reason: 'missing' }
  | { ok: false; reason: 'conflict'; current: Flow };

export type FlowStore = {
  list(): Promise<FlowSummary[]>;
  get(id: string): Promise<Flow | null>;
  // `content`: the graph to start from (a duplicate); empty without it. `id`: the flow's own (the library's flows of
  // pictures share their entry's), whose stored flow is kept when there is one; a new one without it.
  create(name: string, content?: Pick<Flow, 'nodes' | 'edges' | 'viewport'>, id?: string): Promise<Flow>;
  // A client save. It cannot remove a generation; the generation delete route does, as a runner-side write.
  replace(id: string, flow: Flow): Promise<Replaced>;
  // A runner write.
  update(id: string, change: (flow: Flow) => Flow): Promise<Flow | null>;
  remove(id: string): Promise<{ dropped: FlowNode[] } | null>;
};

const now = () => new Date().toISOString();
const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// The newest generated picture or clip, else an uploaded one.
function coverOf(flow: Flow): MediaAsset | null {
  const generated = flow.nodes
    .flatMap((node) => node.generations.filter((generation) => generation.status === 'ok'))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((generation) => generation.assets);
  const uploaded = flow.nodes.flatMap((node) => (node.asset === undefined ? [] : [node.asset]));
  return (
    [...generated, ...uploaded].find((asset): asset is MediaAsset => asset.type === 'image' || asset.type === 'video') ??
    null
  );
}

// The server is the only writer of flow files, and every write to one flow runs under that flow's lock, so writes
// never interleave. Two writers share a flow and own different fields: the runner owns each node's `generations`,
// `pendingJob` and `submitting` (and the flow's `studioVersion` and `chain`), the client everything else, except
// that while a chain runs the `selected` of its nodes is the runner's: it clears it so each step gives its new take.
// A client save keeps the stored runner fields of each node it keeps with the same type, whatever it sent, so it can neither drop a
// generation the runner just added nor bring back a cleared `pendingJob`. Runner writes leave `rev` alone, so they
// never make a client save stale; `rev` guards one client against another (two tabs): an older rev is a conflict.
function keepRunnerFields(incoming: Flow, stored: Flow): { flow: Flow; dropped: FlowNode[] } {
  const byId = new Map(stored.nodes.map((node) => [node.id, node]));
  const kept = (node: FlowNode) => {
    const old = byId.get(node.id);
    return old?.type === node.type ? old : undefined;
  };
  const keptIds = new Set(incoming.nodes.flatMap((node) => (kept(node) ? [node.id] : [])));
  const chained = new Set(stored.chain?.status === 'running' ? stored.chain.steps.map((step) => step.node) : []);
  return {
    flow: {
      ...incoming,
      studioVersion: stored.studioVersion,
      chain: stored.chain,
      nodes: incoming.nodes.map((node) => {
        const old = kept(node);
        return {
          ...node,
          ...(old !== undefined && chained.has(node.id) ? { selected: old.selected } : {}),
          generations: old?.generations ?? [],
          pendingJob: old?.pendingJob,
          submitting: old?.submitting,
          draftSession: old?.draftSession,
        };
      }),
    },
    dropped: stored.nodes.filter((node) => inFlight(node) && !keptIds.has(node.id)),
  };
}

export function createFlowStore(dataDir: string): FlowStore {
  const dir = path.resolve(dataDir, 'flows');
  const locks = new Map<string, Promise<unknown>>();

  // Temp files left by a write that died before its rename.
  const ready = readdir(dir)
    .then((names) =>
      Promise.all(names.filter((name) => name.endsWith('.tmp')).map((name) => rm(path.join(dir, name), { force: true }))),
    )
    .then(
      () => undefined,
      (error: unknown) => {
        if (!isMissing(error)) console.error('[flows] removing leftover temp files failed:', error);
      },
    );

  // Only a valid id maps to a file, and only to one directly inside `dir`.
  function fileOf(id: string): string | null {
    if (!idSchema.safeParse(id).success) return null;
    const file = path.join(dir, `${id}.json`);
    return path.dirname(file) === dir ? file : null;
  }

  function locked<T>(id: string, task: () => Promise<T>): Promise<T> {
    const result = (locks.get(id) ?? Promise.resolve()).then(task);
    const tail = result.catch(() => undefined);
    locks.set(id, tail);
    void tail.then(() => locks.get(id) === tail && locks.delete(id));
    return result;
  }

  // A file holding another id (`ABC.json` read as `abc.json` on a case-insensitive disk) counts as missing.
  async function read(file: string, id: string): Promise<Flow | null> {
    try {
      const flow = flowSchema.parse(JSON.parse(await readFile(file, 'utf8')));
      return flow.id === id ? flow : null;
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  // Write a temp file beside the target, then rename: a reader sees the old file or the new one, never half of one.
  async function write(file: string, flow: Flow): Promise<Flow> {
    const valid = flowSchema.parse(flow);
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

  const withFile = async <T>(id: string, missing: T, task: (file: string) => Promise<T>): Promise<T> => {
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
      const flows = await Promise.all(
        names
          .filter((name) => name.endsWith('.json'))
          .map(async (name) => {
            const id = name.slice(0, -'.json'.length);
            const file = fileOf(id);
            try {
              return file === null ? null : await read(file, id);
            } catch (error) {
              console.error(`[flows] skipping unreadable ${name}:`, error);
              return null;
            }
          }),
      );
      return flows
        .filter((flow) => flow !== null)
        .map((flow) => ({
          id: flow.id,
          name: flow.name,
          updatedAt: flow.updatedAt,
          cover: coverOf(flow),
          running: flow.chain?.status === 'running' || flow.nodes.some(inFlight),
        }))
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async get(id) {
      await ready;
      const file = fileOf(id);
      return file === null ? null : read(file, id);
    },

    async create(name, content = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] }, id = randomUUID()) {
      const flow: Flow = { schema: 1, id, name, updatedAt: now(), rev: 0, studioVersion: null, ...content };
      const created = await withFile(id, null, async (file) => (await read(file, id)) ?? write(file, flow));
      if (created === null) throw new Error(`an invalid flow id ${id}`);
      return created;
    },

    replace(id, incoming) {
      return withFile<Replaced>(id, { ok: false, reason: 'missing' }, async (file) => {
        const stored = await read(file, id);
        if (stored === null) return { ok: false, reason: 'missing' };
        if (incoming.rev !== stored.rev) return { ok: false, reason: 'conflict', current: stored };
        const { flow, dropped } = keepRunnerFields(incoming, stored);
        return { ok: true, flow: await write(file, { ...flow, id, rev: stored.rev + 1, updatedAt: now() }), dropped };
      });
    },

    update(id, change) {
      return withFile(id, null, async (file) => {
        const stored = await read(file, id);
        return stored === null ? null : write(file, { ...change(stored), id, rev: stored.rev, updatedAt: now() });
      });
    },

    remove(id) {
      return withFile(id, null, async (file) => {
        // An unreadable file can still be deleted; it has no jobs we can name.
        const stored = await read(file, id).catch(() => undefined);
        if (stored === null) return null;
        await rm(file);
        return { dropped: stored?.nodes.filter(inFlight) ?? [] };
      });
    },
  };
}
