import type { Flow } from '@spark-flow/core';
import { flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlowStore } from './store';

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, rename: vi.fn(real.rename) };
});

let dataDir = '';
beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(tmpdir(), 'spark-flow-store-'));
});

describe('flow store', () => {
  it("keeps the runner's chain on a client save, and the selection of its nodes while it runs", async () => {
    const store = createFlowStore(dataDir);
    const { id } = await store.create('Chain');
    const chain: NonNullable<Flow['chain']> = {
      id: 'c1',
      from: 'a',
      status: 'running',
      startedAt: '2026-11-10T10:00:00.000Z',
      steps: [{ node: 'a', state: 'running' }],
    };
    const takes = [okGeneration('g1', [{ type: 'image', path: 'a.png' }])];
    const stored = await store.update(id, () => ({ ...makeFlow([node('a', 'image', { generations: takes }), node('b', 'image')], [], id), chain }));
    if (stored === null) throw new Error('no flow');
    const nodes = stored.nodes.map((one) => ({ ...one, selected: 'g1', name: 'renamed' }));
    const saved = await store.replace(id, { ...stored, nodes, chain: undefined });
    expect(saved.ok && saved.flow.chain).toEqual(chain);
    expect(saved.ok && saved.flow.nodes.map((one) => [one.name, one.selected])).toEqual([['renamed', undefined], ['renamed', 'g1']]);
  });

  it('never maps an unsafe id to a file', async () => {
    const outside = path.join(dataDir, 'secret.json');
    await fs.writeFile(outside, '{}');
    const store = createFlowStore(dataDir);
    for (const id of ['../secret', '..', 'a/b', 'a\\b', '', 'x'.repeat(65)]) {
      expect(await store.get(id)).toBeNull();
      expect(await store.remove(id)).toBeNull();
      expect(await store.update(id, (f) => f)).toBeNull();
    }
    expect(await fs.readFile(outside, 'utf8')).toBe('{}');
  });

  it('writes through a temp file renamed into place, leaving none behind', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('One');
    const file = path.join(dataDir, 'flows', `${created.id}.json`);
    expect(vi.mocked(fs.rename)).toHaveBeenLastCalledWith(expect.stringMatching(/\.json\.[0-9a-f-]+\.tmp$/), file);
    const [temp] = vi.mocked(fs.rename).mock.lastCall ?? [];
    expect(path.dirname(String(temp))).toBe(path.dirname(file));
    expect(await fs.readdir(path.join(dataDir, 'flows'))).toEqual([`${created.id}.json`]);
    expect(await store.get(created.id)).toEqual(created);
  });

  it('refuses a save naming a stale rev', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('One');
    const first = await store.replace(created.id, { ...created, name: 'Two' });
    expect(first).toMatchObject({ ok: true, flow: { name: 'Two', rev: 1 } });
    const stale = await store.replace(created.id, { ...created, name: 'Three' });
    expect(stale).toMatchObject({ ok: false, reason: 'conflict', current: { name: 'Two', rev: 1 } });
    expect(await store.replace('missing', created)).toEqual({ ok: false, reason: 'missing' });
  });

  it('serialises writes to one flow', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('Count');
    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.update(created.id, (f) => ({ ...f, viewport: { ...f.viewport, x: f.viewport.x + 1 } })),
      ),
    );
    expect((await store.get(created.id))?.viewport.x).toBe(20);
  });

  it('keeps runner fields on a client save and leaves rev to the client', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('Race');
    const saved = await store.replace(created.id, { ...makeFlow([node('i', 'image')], [], created.id), rev: 0 });
    if (!saved.ok) throw new Error('save failed');
    const added = okGeneration('g1', [{ type: 'image', path: 'scouts/g1.png' }]);
    const afterRunner = await store.update(created.id, (f) => ({
      ...f,
      nodes: f.nodes.map((n) => ({ ...n, generations: [added] })),
    }));
    expect(afterRunner?.rev).toBe(1);
    // The client still holds rev 1 with no generations and a pendingJob it saw earlier.
    const pendingJob = { jobId: 'old-job', request: { kind: 'scout', params: {} }, submittedAt: added.createdAt };
    const client = { ...saved.flow, nodes: saved.flow.nodes.map((n) => ({ ...n, prompt: 'edited', pendingJob })) };
    const result = await store.replace(created.id, client);
    expect(result).toMatchObject({ ok: true, flow: { rev: 2 } });
    const stored = await store.get(created.id);
    expect(stored?.nodes[0]).toMatchObject({ prompt: 'edited', generations: [added] });
    expect(stored?.nodes[0]?.pendingJob).toBeUndefined();
  });

  it('lets a runner write and a stale client save, run at the same time, both land', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('Race');
    await store.update(created.id, () => makeFlow([node('i', 'image')], [], created.id));
    for (let round = 0; round < 15; round += 1) {
      const stale = await store.get(created.id);
      if (stale === null) throw new Error('no flow');
      const added = okGeneration(`g${round}`, [{ type: 'image', path: `scouts/${round}.png` }]);
      const results = await Promise.all([
        store.update(created.id, (f) => ({ ...f, nodes: f.nodes.map((n) => ({ ...n, generations: [...n.generations, added] })) })),
        store.replace(created.id, { ...stale, name: `Round ${round}` }),
      ]);
      expect(results[1]).toMatchObject({ ok: true });
    }
    const stored = await store.get(created.id);
    expect(stored).toMatchObject({ name: 'Round 14', rev: 15 });
    expect(stored?.nodes[0]?.generations.map((g) => g.id)).toEqual(Array.from({ length: 15 }, (_, i) => `g${i}`));
  });

  it('drops runner fields of a node whose type changed, and reports jobs a save or delete dropped', async () => {
    const store = createFlowStore(dataDir);
    const created = await store.create('Drop');
    const pendingJob = { jobId: 'job-1', request: { kind: 'scout', params: {} }, submittedAt: '2026-11-10T10:00:00.000Z' };
    const busy = node('i', 'image', { pendingJob, generations: [okGeneration('g', [])] });
    await store.update(created.id, () => makeFlow([busy, node('j', 'image', { pendingJob: { ...pendingJob, jobId: 'job-2' } })], [], created.id));
    const stored = await store.get(created.id);
    if (stored === null) throw new Error('no flow');
    const retyped: Flow = { ...stored, nodes: stored.nodes.map((n) => (n.id === 'i' ? { ...n, type: 'video' } : n)) };
    const saved = await store.replace(created.id, retyped);
    if (!saved.ok) throw new Error('save failed');
    expect(saved.flow.nodes[0]).toMatchObject({ type: 'video', generations: [], pendingJob: undefined });
    expect(saved.dropped.map((n) => n.pendingJob?.jobId)).toEqual(['job-1']);
    expect((await store.remove(created.id))?.dropped.map((n) => n.pendingJob?.jobId)).toEqual(['job-2']);
  });

  it('treats a file holding another id as missing, and removes leftover temp files on start', async () => {
    const flows = path.join(dataDir, 'flows');
    await fs.mkdir(flows, { recursive: true });
    // What `ABC.json` reads as on a case-insensitive disk when `abc.json` holds flow "abc".
    await fs.writeFile(path.join(flows, 'ABC.json'), JSON.stringify(makeFlow([], [], 'abc')));
    await fs.writeFile(path.join(flows, 'x.json.1234.tmp'), '{');
    const store = createFlowStore(dataDir);
    expect(await store.get('ABC')).toBeNull();
    expect(await store.update('ABC', (f) => f)).toBeNull();
    expect(await store.replace('ABC', makeFlow([], [], 'ABC'))).toEqual({ ok: false, reason: 'missing' });
    expect(await fs.readdir(flows)).toEqual(['ABC.json']);
  });

  it('lists flows newest first with a cover, skipping unreadable files', async () => {
    const store = createFlowStore(dataDir);
    // Each flow written at its own time: two writes in one millisecond would leave the order to chance.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.parse('2026-11-10T10:00:00.000Z'));
      const empty = await store.create('Empty');
      vi.setSystemTime(Date.parse('2026-11-10T10:00:01.000Z'));
      const pictured = await store.create('Pictured');
      await store.update(pictured.id, (f) => ({
        ...f,
        nodes: [node('i', 'image', { generations: [okGeneration('g', [{ type: 'image', path: 'scouts/a.png' }])] })],
      }));
      await fs.writeFile(path.join(dataDir, 'flows', 'broken.json'), '{');
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const list = await store.list();
      expect(list.map((f) => [f.id, f.cover])).toEqual([
        [pictured.id, { type: 'image', path: 'scouts/a.png' }],
        [empty.id, null],
      ]);
      expect(await store.remove(empty.id)).toEqual({ dropped: [] });
      expect(await store.get(empty.id)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
