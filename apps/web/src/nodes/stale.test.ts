import { flowSchema, inputsHash } from '@spark-flow/core';
import { edge, flow, node, okGeneration } from '@spark-flow/core/fixtures';
import { describe, expect, it } from 'vitest';
import { toCanvas } from '../flow/convert';
import { staleNodes } from './stale';

const made = flowSchema.parse(
  flow([node('t', 'text', { prompt: 'a fox' }), node('i', 'image', { generations: [okGeneration('g1', [{ type: 'image', path: 'scouts/1.png' }])] })], [
    edge('t', 'i', 'prompt'),
  ]),
);
// The image as made from the flow as it is.
const fresh = {
  ...made,
  nodes: made.nodes.map((one) =>
    one.id === 'i' ? { ...one, generations: one.generations.map((g) => ({ ...g, inputsHash: inputsHash(made, 'i') })) } : one,
  ),
};

describe('staleNodes', () => {
  it('marks a node whose inputs changed, and reuses its answer when only positions change', () => {
    const graph = toCanvas(fresh);
    const first = staleNodes(graph);
    expect([...first]).toEqual([]);
    const moved = { ...graph, nodes: graph.nodes.map((one) => ({ ...one, position: { x: one.position.x + 10, y: 0 } })) };
    expect(staleNodes(moved)).toBe(first);
    const edited = { ...graph, nodes: graph.nodes.map((one) => (one.id === 't' ? { ...one, data: { ...one.data, prompt: 'a cat' } } : one)) };
    expect([...staleNodes(edited)]).toEqual(['i']);
  });
});
