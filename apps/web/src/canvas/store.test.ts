import { flowSchema } from '@spark-flow/core';
import { edge, flow, node, okGeneration } from '@spark-flow/core/fixtures';
import { beforeEach, describe, expect, it } from 'vitest';
import { docKey } from '../flow/convert';
import { deletionOf } from './deletion';
import { currentFlow, nextRequest, useCanvas } from './store';

const pending = { jobId: 'job-1', request: { kind: 'scout', params: {} }, submittedAt: '2026-11-10T10:00:00.000Z' };
// As the server sends it: parsed by the flow schema, so every node has its keys in the schema's order.
const stored = flowSchema.parse(
  flow(
    [
      node('t', 'text', { prompt: 'a fox' }),
      node('i', 'image', { selected: 'g1', generations: [okGeneration('g1', [{ type: 'image', path: 'scouts/1.png' }])] }),
    ],
    [edge('t', 'i', 'prompt')],
  ),
);
const canvas = () => useCanvas.getState();
const nodeOf = (id: string) => canvas().nodes.find((one) => one.id === id);

beforeEach(() => canvas().load(stored));

describe('canvas store', () => {
  it('does not count a flow it just loaded as changed', () => {
    const shown = currentFlow();
    expect(shown && docKey(shown)).toBe(canvas().savedKey);
  });

  it('adds a Frame node beside a clip, connected and taking its time, and removes both in one undo', () => {
    canvas().load(flowSchema.parse(flow([node('v', 'video', { position: { x: 100, y: 50 } })])));
    const id = canvas().addFrame('v', 2.35);
    expect(nodeOf(id)).toMatchObject({ type: 'frame', position: { x: 100 + 440 + 120, y: 50 }, selected: true, data: { name: 'Frame', params: { at: 2.35 } } });
    expect(canvas().edges).toMatchObject([{ source: 'v', sourceHandle: 'out', target: id, targetHandle: 'video', data: { type: 'video' } }]);
    canvas().undo();
    expect(canvas().nodes.map((one) => one.id)).toEqual(['v']);
    expect(canvas().edges).toEqual([]);
  });

  it('adds a Trim node beside a sound, cutting all of it, and gives a Trim node the type of what it is connected to', () => {
    canvas().load(flowSchema.parse(flow([node('s', 'tts'), node('t', 'trim'), node('u', 'upscale')])));
    const id = canvas().addTrim('s', 'audio');
    expect(nodeOf(id)).toMatchObject({ type: 'trim', data: { name: 'Trim', params: { media: 'audio', from: 'start', to: 'end' }, generations: [] } });
    expect(canvas().edges).toMatchObject([{ source: 's', target: id, targetHandle: 'audio', data: { type: 'audio' } }]);
    canvas().addEdge({ source: 't', target: 'u', port: 'video', type: 'video' });
    expect(nodeOf('t')?.data.params).toEqual({ media: 'video' });
    expect(nodeOf('u')?.data.params).toEqual({});
  });

  it('undoes graph changes only, keeping what was typed since', () => {
    canvas().checkpoint();
    canvas().onNodesChange([{ type: 'position', id: 't', position: { x: 300, y: 40 } }]);
    canvas().updateNode('t', { prompt: 'a fox in snow', params: { seed: 3 } });
    canvas().undo();
    expect(nodeOf('t')?.position).toEqual({ x: 0, y: 0 });
    expect(nodeOf('t')?.data).toMatchObject({ prompt: 'a fox in snow', params: { seed: 3 } });
    canvas().redo();
    expect(nodeOf('t')?.position).toEqual({ x: 300, y: 40 });
  });

  it('asks before deleting a node with runs, and such a deletion cannot be undone', () => {
    const image = nodeOf('i');
    const text = nodeOf('t');
    expect(text && deletionOf([text])).toBeNull();
    expect(image && deletionOf([image])).toMatchObject({ ids: ['i'], detail: 'This also deletes its 1 generation. It cannot be undone.' });
    expect(image && deletionOf([{ ...image, data: { ...image.data, generations: [], pendingJob: pending } }])?.detail).toBe(
      'This also cancels its run. It cannot be undone.',
    );
    canvas().checkpoint();
    canvas().removeNodes(['i'], true);
    canvas().undo();
    expect(nodeOf('i')).toBeUndefined();
    expect(canvas().edges).toEqual([]);
  });

  it('removes one connection as an undo step, by id or as the selected edge', () => {
    const [only] = canvas().edges;
    canvas().removeEdges([only?.id ?? '']);
    expect(canvas().edges).toEqual([]);
    canvas().undo();
    expect(canvas().edges.map((one) => one.id)).toEqual([only?.id]);
    canvas().redo();
    expect(canvas().edges).toEqual([]);
    canvas().undo();
    // An edge that is not there leaves no undo step.
    const steps = canvas().past.length;
    canvas().removeEdges(['gone']);
    expect(canvas().past).toHaveLength(steps);
    canvas().onEdgesChange([{ type: 'select', id: only?.id ?? '', selected: true }]);
    canvas().removeSelection();
    expect(canvas().edges).toEqual([]);
    expect(canvas().nodes).toHaveLength(2);
    canvas().undo();
    expect(canvas().edges).toHaveLength(1);
  });

  it('keeps unchanged nodes as the same objects when the server copy is read again', () => {
    const before = canvas().nodes;
    canvas().synced(flowSchema.parse(stored), nextRequest());
    expect(canvas().nodes).toBe(before);
  });

  it('takes the flow of a conflict without older runner fields', () => {
    const older = nextRequest();
    const running = { ...stored, nodes: stored.nodes.map((one) => ({ ...one, pendingJob: pending })) };
    canvas().synced(running, nextRequest());
    canvas().load({ ...stored, name: 'Theirs' }, older);
    expect(canvas().meta?.name).toBe('Theirs');
    expect(nodeOf('i')?.data.pendingJob).toEqual(pending);
  });
});

describe('a "Run from here" read from the server', () => {
  const chain = (status: 'running' | 'done') => ({
    id: 'c1',
    from: 't',
    status,
    startedAt: '2026-11-10T10:00:00.000Z',
    steps: [{ node: 'i', state: status === 'running' ? ('running' as const) : ('done' as const) }],
  });
  const cleared = (status: 'running' | 'done') => ({
    ...stored,
    chain: chain(status),
    nodes: stored.nodes.map((one) => (one.id === 'i' ? { ...one, selected: undefined } : one)),
  });

  it("takes the chain and its nodes' output choice while it runs, or when it ended unseen; not after", () => {
    canvas().synced(cleared('running'), nextRequest());
    expect(canvas().meta?.chain?.status).toBe('running');
    expect(nodeOf('i')?.data.selected).toBeUndefined();

    canvas().load(stored);
    canvas().synced(cleared('done'), nextRequest());
    expect(nodeOf('i')?.data.selected).toBeUndefined();

    canvas().updateNode('i', { selected: 'g1' });
    canvas().synced(cleared('done'), nextRequest());
    expect(nodeOf('i')?.data.selected).toBe('g1');
  });
});

describe('duplicating a node', () => {
  it('does not copy consent to clone a voice', () => {
    canvas().load(flowSchema.parse(flow([node('s', 'tts', { params: { consent: 'uploads/a.wav', top_k: 3 } })])));
    canvas().duplicateNodes(['s']);
    const copy = canvas().nodes.find((one) => one.id !== 's');
    expect(copy?.data.params).toEqual({ top_k: 3 });
    expect(nodeOf('s')?.data.params['consent']).toBe('uploads/a.wav');
  });
});
