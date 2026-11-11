import { inputPort, nodeOutput, type MediaAsset, type PortType } from '@spark-flow/core';
import { toFlowNode, type CanvasEdge, type CanvasNode } from '../flow/convert';

// One connection into a node: the edge, the picture or clip it brings (if any), and what removing it is called
// ("Disconnect Picture from First frame").
export type Connected = { edge: string; type: PortType; asset: MediaAsset | undefined; label: string };

export function connectedInputs(nodeId: string, edges: readonly CanvasEdge[], nodes: readonly CanvasNode[]): Connected[] {
  const target = nodes.find((node) => node.id === nodeId);
  return edges
    .filter((edge) => edge.target === nodeId)
    .map((edge) => {
      const source = nodes.find((node) => node.id === edge.source);
      const type = edge.data?.type ?? 'text';
      const asset = source
        ? nodeOutput(toFlowNode(source)).find((one): one is MediaAsset => one.type === type && (one.type === 'image' || one.type === 'video'))
        : undefined;
      const port = target?.type ? inputPort(target.type, edge.targetHandle ?? '')?.label : undefined;
      const name = source?.data.name ?? 'input';
      return { edge: edge.id, type, asset, label: port ? `Disconnect ${name} from ${port}` : `Disconnect ${name}` };
    });
}
