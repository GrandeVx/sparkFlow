import { flowSchema, type Flow } from '@spark-flow/core';
import { flow, node, okGeneration } from '@spark-flow/core/fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvas } from '../canvas/store';
import { watchCanvas } from './autosave';
import { docKey } from './convert';

vi.mock('./convert', async (actual) => {
  const real = await actual<typeof import('./convert')>();
  return { ...real, docKey: vi.fn(real.docKey) };
});

const stored = flowSchema.parse({
  ...flow([node('n', 'image', { prompt: 'a fox', generations: [okGeneration('g1', [{ type: 'image', path: 'scouts/a.png' }])] })], [], 'A'),
  chain: { id: 'c1', from: 'n', status: 'done', startedAt: '2026-11-10T10:00:00.000Z', steps: [{ node: 'n', state: 'done' }] },
});
const canvas = () => useCanvas.getState();
let puts: Flow[] = [];
let unwatch = () => undefined as void;

beforeEach(() => {
  puts = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('fetch', (_url: string, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body)) as Flow;
    puts = [...puts, body];
    return Promise.resolve(new Response(JSON.stringify({ ...stored, ...body, nodes: stored.nodes, rev: body.rev + 1 }), { status: 200 }));
  });
  canvas().load(stored);
  unwatch = watchCanvas();
  vi.mocked(docKey).mockClear();
});
afterEach(() => {
  unwatch();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const move = (x: number, dragging: boolean) => canvas().onNodesChange([{ type: 'position', id: 'n', position: { x, y: 0 }, dragging }]);

describe('autosave scheduling', () => {
  it('saves a prompt edit once, after the debounce, working out the key once', async () => {
    for (const prompt of ['a', 'a c', 'a ca', 'a cat']) canvas().updateNode('n', { prompt });
    expect(canvas().saveStatus).toBe('saving');
    expect(docKey).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(puts).toHaveLength(1);
    expect(docKey).toHaveBeenCalledTimes(1);
    expect(puts[0]?.nodes[0]?.prompt).toBe('a cat');
    expect(canvas().saveStatus).toBe('saved');
  });

  it('sends no runner fields: no generations, job or chain', async () => {
    canvas().updateNode('n', { prompt: 'a cat' });
    await vi.advanceTimersByTimeAsync(600);
    expect(puts[0]?.nodes[0]?.generations).toEqual([]);
    expect(puts[0]?.chain).toBeUndefined();
    // The server's answer keeps them, and the canvas shows them.
    expect(canvas().nodes[0]?.data.generations).toHaveLength(1);
  });

  it('does not save, or say "Saving", on a selection or a measurement', async () => {
    canvas().onNodesChange([{ type: 'select', id: 'n', selected: true }]);
    canvas().onNodesChange([{ type: 'dimensions', id: 'n', dimensions: { width: 440, height: 300 } }]);
    canvas().onEdgesChange([]);
    expect(canvas().saveStatus).toBe('saved');
    await vi.advanceTimersByTimeAsync(2000);
    expect(puts).toHaveLength(0);
    expect(docKey).not.toHaveBeenCalled();
  });

  it('does not save the view: it is not part of what is stored', () => {
    expect(docKey({ ...stored, viewport: { x: 500, y: -20, zoom: 2 } })).toBe(docKey(stored));
  });

  it('does not save while a node is dragged, then saves once when it is dropped', async () => {
    for (let x = 1; x <= 30; x += 1) {
      move(x, true);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(puts).toHaveLength(0);
    expect(canvas().saveStatus).toBe('saved');
    move(30, false);
    await vi.advanceTimersByTimeAsync(600);
    expect(puts).toHaveLength(1);
    expect(puts[0]?.nodes[0]?.position).toEqual({ x: 30, y: 0 });
  });
});
