import { flowSchema, type Flow } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { docKey, toCanvas, toFlow } from './convert';

const stored: Flow = flowSchema.parse({
  schema: 1,
  id: 'f1',
  name: 'Perfume',
  updatedAt: '2026-11-10T10:00:00.000Z',
  rev: 3,
  studioVersion: '4.4.1',
  viewport: { x: 10, y: -20, zoom: 0.5 },
  nodes: [
    { id: 't', type: 'text', name: 'Text', position: { x: 0, y: 0 }, prompt: 'a bottle', params: {}, generations: [] },
    {
      id: 'i',
      type: 'image',
      name: 'Image',
      position: { x: 400, y: 50 },
      prompt: '',
      params: { image_model: 'qwen' },
      generations: [
        {
          id: 'g1',
          createdAt: '2026-11-10T10:00:00.000Z',
          status: 'ok',
          request: { kind: 'scout', params: {} },
          assets: [{ type: 'image', path: 'scouts/a.png' }],
        },
      ],
      selected: 'g1',
    },
    {
      id: 'u',
      type: 'upload',
      name: 'cat.mp4',
      position: { x: 0, y: 300 },
      prompt: '',
      params: {},
      generations: [],
      asset: { type: 'video', path: 'uploads/cat.mp4' },
    },
    { id: 'v', type: 'video', name: 'Video', position: { x: 800, y: 0 }, prompt: '', params: {}, generations: [] },
  ],
  edges: [
    { id: 'e1', from: { node: 't' }, to: { node: 'i', port: 'prompt' } },
    { id: 'e2', from: { node: 'i' }, to: { node: 'v', port: 'first' } },
    { id: 'e3', from: { node: 'u' }, to: { node: 'v', port: 'refVideos' } },
  ],
});

describe('flow <-> canvas', () => {
  it('round-trips a stored flow unchanged', () => {
    const { meta, nodes, edges } = toCanvas(stored);
    expect(toFlow(meta, nodes, edges)).toEqual(stored);
  });

  it('colours each edge by its target port type', () => {
    expect(toCanvas(stored).edges.map((edge) => edge.data?.type)).toEqual(['text', 'image', 'video']);
  });

  it("gives a loaded flow the key it was stored under, whatever order the server's keys come in", () => {
    const { meta, nodes, edges } = toCanvas(stored);
    expect(docKey(toFlow(meta, nodes, edges))).toBe(docKey(stored));
  });

  it('ignores runner fields when deciding whether to save', () => {
    const ran = { ...stored, rev: 9, nodes: stored.nodes.map((node) => ({ ...node, generations: [] })) };
    expect(docKey(ran)).toBe(docKey(stored));
    expect(docKey({ ...stored, name: 'Other' })).not.toBe(docKey(stored));
  });
});
