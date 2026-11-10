import { nodeOutput, portTypes, type PortType } from '@spark-flow/core';
import { useShallow } from 'zustand/react/shallow';
import { useCanvas } from '../canvas/store';
import { toFlowNode } from '../flow/convert';

// An input a prompt can mention: the edge, its upstream node's name, the port's type, and a picture or clip to
// show for it.
export type Mentionable = { edge: string; name: string; type: PortType; thumb: { type: 'image' | 'video'; path: string } | null };

const SEP = '\u0000';

// The node's incoming edges as mentionables, in edge order. Read as strings so the list only changes when they do.
export function useMentionables(nodeId: string): Mentionable[] {
  const rows = useCanvas(
    useShallow((state) =>
      state.edges
        .filter((edge) => edge.target === nodeId)
        .map((edge) => {
          const from = state.nodes.find((node) => node.id === edge.source);
          const media = from && nodeOutput(toFlowNode(from)).find((asset) => asset.type === 'image' || asset.type === 'video');
          const thumb = media && media.type !== 'text' && media.type !== 'audio' ? `${media.type}:${media.path}` : '';
          return [edge.id, from?.data.name ?? '', edge.data?.type ?? 'text', thumb].join(SEP);
        }),
    ),
  );
  return rows.map((row) => {
    const [edge = '', name = '', type = 'text', thumb = ''] = row.split(SEP);
    const [kind, ...path] = thumb.split(':');
    return {
      edge,
      name,
      type: portTypes.find((one) => one === type) ?? 'text',
      thumb: thumb === '' ? null : { type: kind === 'video' ? 'video' : 'image', path: path.join(':') },
    };
  });
}
