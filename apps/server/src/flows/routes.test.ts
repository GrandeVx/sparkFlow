import type { Flow } from '@spark-flow/core';
import { flow as makeFlow, node, okGeneration } from '@spark-flow/core/fixtures';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { Runner } from '../runner/runner';
import { createFlowStore, type FlowStore } from './store';

const runner: Runner = {
  run: async (flowId, nodeId) => ({ status: 202, body: { job: `${flowId}/${nodeId}` } }),
  runFrom: async (flowId, nodeId) => ({ status: 202, body: { chain: `${flowId}/${nodeId}`, nodes: [nodeId] } }),
  cancel: async () => ({ status: 409, body: { error: 'This node is not running' } }),
  approveDraft: async () => ({ status: 404, body: { error: 'No active draft' } }),
  refineDraft: async () => ({ status: 404, body: { error: 'No active draft' } }),
  discardDraft: async () => ({ status: 204 }),
  reattach: async () => undefined,
  release: vi.fn(async () => undefined),
  runsOn: () => 0,
  cancelRunsOn: () => undefined,
  studioActivity: async () => null,
};
const json = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...headers },
});

let app: ReturnType<typeof createApp>;
let store: FlowStore;
beforeEach(async () => {
  store = createFlowStore(await mkdtemp(path.join(tmpdir(), 'spark-flow-routes-')));
  app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], flows: { store, runner } });
});

describe('/app-api/flows', () => {
  it('creates, lists, gets, replaces and deletes a flow', async () => {
    const created = await app.request('/app-api/flows', json('POST', { name: 'Fox' }));
    expect(created.status).toBe(201);
    const flow = (await created.json()) as Flow;
    expect(flow).toMatchObject({ schema: 1, name: 'Fox', rev: 0, nodes: [], edges: [] });

    expect(await (await app.request('/app-api/flows')).json()).toEqual([
      { id: flow.id, name: 'Fox', updatedAt: flow.updatedAt, cover: null, running: false },
    ]);
    expect(await (await app.request(`/app-api/flows/${flow.id}`)).json()).toEqual(flow);

    const put = await app.request(`/app-api/flows/${flow.id}`, json('PUT', { ...flow, name: 'Fox 2' }));
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ name: 'Fox 2', rev: 1 });
    const stale = await app.request(`/app-api/flows/${flow.id}`, json('PUT', { ...flow, name: 'Fox 3' }));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ flow: { name: 'Fox 2', rev: 1 } });

    expect(runner.release).toHaveBeenLastCalledWith([]);
    expect((await app.request(`/app-api/flows/${flow.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(runner.release).toHaveBeenCalledTimes(2);
    expect((await app.request(`/app-api/flows/${flow.id}`)).status).toBe(404);
  });

  it('duplicates a flow with its generations but without its jobs in flight, and says which flows run', async () => {
    const source = await store.create('Fox');
    const pending = { jobId: 'job1', request: { kind: 'scout', params: {} }, submittedAt: new Date().toISOString() };
    const nodes = [
      node('a', 'image', { generations: [okGeneration('g', [])], pendingJob: pending }),
      node('b', 'video'),
      node('t', 'tts', { params: { consent: 'uploads/voice.wav', temperature: 0.7 } }),
    ];
    const edges = [{ id: 'e1', from: { node: 'a' }, to: { node: 'b', port: 'first' } }];
    await store.update(source.id, (f) => ({ ...f, nodes, edges, viewport: { x: 5, y: 6, zoom: 0.5 } }));

    const res = await app.request(`/app-api/flows/${source.id}/duplicate`, { method: 'POST' });
    expect(res.status).toBe(201);
    const copy = (await res.json()) as Flow;
    expect(copy).toMatchObject({ name: 'Fox copy', rev: 0, edges, viewport: { x: 5, y: 6, zoom: 0.5 } });
    expect(copy.id).not.toBe(source.id);
    expect(copy.nodes.map((one) => [one.id, one.generations.length, one.pendingJob, one.params])).toEqual([
      ['a', 1, undefined, {}],
      ['b', 0, undefined, {}],
      // The consent to clone a voice is not copied.
      ['t', 0, undefined, { temperature: 0.7 }],
    ]);
    expect((await store.get(source.id))?.nodes[2]?.params).toEqual({ consent: 'uploads/voice.wav', temperature: 0.7 });

    const list = (await (await app.request('/app-api/flows')).json()) as { id: string; running: boolean }[];
    expect(Object.fromEntries(list.map((one) => [one.id, one.running]))).toEqual({ [source.id]: true, [copy.id]: false });
    expect((await app.request('/app-api/flows/missing/duplicate', { method: 'POST' })).status).toBe(404);
  });

  it('validates bodies and ids', async () => {
    expect((await app.request('/app-api/flows', json('POST', '{'))).status).toBe(400);
    const flow = (await (await app.request('/app-api/flows', json('POST', ''))).json()) as Flow;
    expect(flow.name).toBe('Untitled flow');
    expect((await app.request(`/app-api/flows/${flow.id}`, json('PUT', { ...flow, nodes: 'x' }))).status).toBe(400);
    expect((await app.request(`/app-api/flows/${flow.id}`, json('PUT', { ...flow, id: 'other' }))).status).toBe(400);
    expect((await app.request('/app-api/flows/..%2Fsecret')).status).toBe(404);
    const looped = {
      ...flow,
      nodes: [node('a', 'image'), node('b', 'video')],
      edges: [
        { id: 'e1', from: { node: 'a' }, to: { node: 'b', port: 'first' } },
        { id: 'e2', from: { node: 'b' }, to: { node: 'a', port: 'images' } },
      ],
    };
    const refused = await app.request(`/app-api/flows/${flow.id}`, json('PUT', looped));
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('the edges form a loop');
  });

  it('sits behind the request guard', async () => {
    const res = await app.request('/app-api/flows', json('POST', {}, { host: 'localhost:7880', origin: 'http://evil.test' }));
    expect(res.status).toBe(403);
    expect((await app.request('/app-api/flows', { headers: { host: 'evil.test' } })).status).toBe(403);
  });

  it("answers run and cancel with the runner's result", async () => {
    const run = await app.request('/app-api/flows/f1/nodes/n1/run', { method: 'POST' });
    expect(run.status).toBe(202);
    expect(await run.json()).toEqual({ job: 'f1/n1' });
    expect((await app.request('/app-api/flows/f1/nodes/n1/cancel', { method: 'POST' })).status).toBe(409);
    const from = await app.request('/app-api/flows/f1/nodes/n1/run-from', { method: 'POST' });
    expect(from.status).toBe(202);
    expect(await from.json()).toEqual({ chain: 'f1/n1', nodes: ['n1'] });
  });

  it('deletes a generation, and the selection of it, and nothing else', async () => {
    const { id } = await store.create('Fox');
    const takes = [okGeneration('g1', [{ type: 'image', path: 'a.png' }]), okGeneration('g2', [{ type: 'image', path: 'b.png' }])];
    await store.update(id, () => makeFlow([node('i', 'image', { selected: 'g1', generations: takes })], [], id));
    const res = await app.request(`/app-api/flows/${id}/nodes/i/generations/g1`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    const kept = (await store.get(id))?.nodes[0];
    expect(kept?.generations.map((one) => one.id)).toEqual(['g2']);
    expect(kept?.selected).toBeUndefined();
    expect(((await res.json()) as Flow).nodes[0]?.generations).toHaveLength(1);
    expect((await app.request(`/app-api/flows/${id}/nodes/i/generations/g1`, { method: 'DELETE' })).status).toBe(404);
    expect((await app.request(`/app-api/flows/${id}/nodes/nope/generations/g2`, { method: 'DELETE' })).status).toBe(404);
    expect((await app.request('/app-api/flows/missing/nodes/i/generations/g2', { method: 'DELETE' })).status).toBe(404);
  });
});
