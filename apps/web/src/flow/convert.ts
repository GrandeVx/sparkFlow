import { inputPort, type Edge as FlowEdge, type Flow, type FlowNode, type NodeType, type PortType } from '@spark-flow/core';
import type { Edge, Node } from '@xyflow/react';

// Everything a stored node has besides what React Flow keeps itself.
export type NodeData = Omit<FlowNode, 'id' | 'type' | 'position'>;
export type CanvasNode = Node<NodeData, NodeType>;
// `type` colours the edge; it is derived from the target port and never stored.
export type CanvasEdge = Edge<{ type: PortType }>;
// The flow without its graph.
export type FlowMeta = Omit<Flow, 'nodes' | 'edges'>;

export const OUTPUT_HANDLE = 'out';
// A second output, for a type a node gives besides its first: a Character node's voice.
export const VOICE_HANDLE = 'out-audio';

// The output handle an edge carrying `type` leaves a node of `nodeType` from.
export const outputHandle = (nodeType: NodeType | undefined, type: PortType) =>
  nodeType === 'character' && type === 'audio' ? VOICE_HANDLE : OUTPUT_HANDLE;

export function toFlowNode(node: CanvasNode): FlowNode {
  return { ...node.data, id: node.id, type: node.type ?? 'text', position: node.position };
}

export function toCanvasNode({ id, type, position, ...data }: FlowNode): CanvasNode {
  return { id, type, position, data };
}

export function toCanvasEdge(edge: FlowEdge, nodes: readonly FlowNode[]): CanvasEdge {
  const target = nodes.find((node) => node.id === edge.to.node);
  const type = (target && inputPort(target.type, edge.to.port)?.type) ?? 'text';
  return {
    id: edge.id,
    source: edge.from.node,
    sourceHandle: outputHandle(nodes.find((node) => node.id === edge.from.node)?.type, type),
    target: edge.to.node,
    targetHandle: edge.to.port,
    type: 'typed',
    data: { type },
  };
}

export function toFlowEdge(edge: CanvasEdge): FlowEdge {
  return { id: edge.id, from: { node: edge.source }, to: { node: edge.target, port: edge.targetHandle ?? '' } };
}

export function toCanvas({ nodes, edges, ...meta }: Flow): { meta: FlowMeta; nodes: CanvasNode[]; edges: CanvasEdge[] } {
  return { meta, nodes: nodes.map(toCanvasNode), edges: edges.map((edge) => toCanvasEdge(edge, nodes)) };
}

export function toFlow(meta: FlowMeta, nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): Flow {
  return { ...meta, nodes: nodes.map(toFlowNode), edges: edges.map(toFlowEdge) };
}

// Objects with their keys sorted, so equal flows give equal JSON whatever order their keys were built in.
const sortedKeys = (_key: string, value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value;

// What the client owns in a flow: a change here needs a save. Runner fields, save bookkeeping and the viewport (kept
// per browser, see canvas/viewport.ts) are left out.
export function docKey({ name, nodes, edges }: Flow): string {
  return JSON.stringify(
    { name, nodes: nodes.map((node) => ({ ...node, generations: [], pendingJob: undefined, submitting: undefined, draftSession: undefined })), edges },
    sortedKeys,
  );
}

// The fields of a node's data the runner owns: they never need a save.
const runnerKeys: ReadonlySet<string> = new Set(['generations', 'pendingJob', 'submitting', 'draftSession']);
const sameClientData = (a: NodeData, b: NodeData) => {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => runnerKeys.has(key) || a[key as keyof NodeData] === b[key as keyof NodeData]);
};
const sameNode = (a: CanvasNode, b: CanvasNode | undefined) =>
  a === b ||
  (b !== undefined &&
    a.id === b.id &&
    a.type === b.type &&
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    sameClientData(a.data, b.data));
const sameEdge = (a: CanvasEdge, b: CanvasEdge | undefined) =>
  a === b || (b !== undefined && a.id === b.id && a.source === b.source && a.target === b.target && a.targetHandle === b.targetHandle);

// Whether the stored flow may differ between two canvas states, by reference and a few fields, without building it:
// selecting, measuring, a run's new generation or the viewport do not count. It may say yes for an edit undone
// meanwhile; docKey decides then.
export function docChanged(
  a: { meta: FlowMeta | null; nodes: readonly CanvasNode[]; edges: readonly CanvasEdge[] },
  b: { meta: FlowMeta | null; nodes: readonly CanvasNode[]; edges: readonly CanvasEdge[] },
): boolean {
  if (a.meta?.id !== b.meta?.id || a.meta?.name !== b.meta?.name) return true;
  if (a.nodes !== b.nodes && (a.nodes.length !== b.nodes.length || a.nodes.some((node, i) => !sameNode(node, b.nodes[i])))) return true;
  return a.edges !== b.edges && (a.edges.length !== b.edges.length || a.edges.some((edge, i) => !sameEdge(edge, b.edges[i])));
}
