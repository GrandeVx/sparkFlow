import { edge, flow, node, pictureNode } from '@spark-flow/core/fixtures';
import { describe, expect, it } from 'vitest';
import { toCanvas } from '../flow/convert';
import { connectedInputs } from './connected';

describe('connected inputs', () => {
  it('names each connection by its source and port, so one picture feeding two ports removes the right edge', () => {
    const { nodes, edges } = toCanvas(
      flow([{ ...pictureNode('p'), name: 'Picture' }, node('t', 'text', { name: 'Text', prompt: 'a fox' }), node('v', 'video')], [
        edge('p', 'v', 'first'),
        edge('p', 'v', 'last'),
        edge('t', 'v', 'prompt'),
      ]),
    );
    expect(connectedInputs('v', edges, nodes).map(({ edge: id, type, asset, label }) => ({ id, type, asset: asset?.path, label }))).toEqual([
      { id: 'p-v-first', type: 'image', asset: 'scouts/p.png', label: 'Disconnect Picture from First frame' },
      { id: 'p-v-last', type: 'image', asset: 'scouts/p.png', label: 'Disconnect Picture from Last frame' },
      { id: 't-v-prompt', type: 'text', asset: undefined, label: 'Disconnect Text from Prompt' },
    ]);
  });
});
