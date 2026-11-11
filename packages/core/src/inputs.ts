import type { Asset } from './assets';
import type { Flow, FlowNode, Generation } from './flow';
import { nodeType, type PortType } from './nodes';

// The type a node gives, or null for an Upload node with no file yet.
export function outputType(node: FlowNode): PortType | null {
  return node.type === 'upload' ? (node.asset?.type ?? null) : (nodeType(node.type).outputs[0] ?? null);
}

export function selectedGeneration(node: FlowNode): Generation | undefined {
  const ok = node.generations.filter((generation) => generation.status === 'ok');
  return ok.find((generation) => generation.id === node.selected) ?? ok.at(-1);
}

// What a node gives downstream; empty when it has nothing yet.
export function nodeOutput(node: FlowNode): Asset[] {
  if (node.type === 'text') return node.prompt.trim() === '' ? [] : [{ type: 'text', text: node.prompt }];
  if (node.type === 'upload') return node.asset === undefined ? [] : [node.asset];
  return selectedGeneration(node)?.assets ?? [];
}

export type ResolvedInputs = Record<string, Asset[]>;
export type InputProblem = { port: string; node: string; reason: string };
// One incoming edge and what its upstream node gives that the port takes.
export type ResolvedEdge = { id: string; port: string; type: PortType; from: FlowNode; assets: Asset[] };
export type Resolved = { inputs: ResolvedInputs; edges: ResolvedEdge[]; problems: InputProblem[] };

const typeWords: Record<PortType, string> = { image: 'a picture', video: 'a video', audio: 'a sound', text: 'a text' };

// Why `one` gives a port of `type` nothing: an Upload node may hold a file of another type.
const nothingYet = (one: FlowNode, type: PortType) =>
  one.type === 'text'
    ? `${one.name} is empty`
    : one.type === 'upload'
      ? one.asset === undefined
        ? `${one.name} has no file yet`
        : `${one.name} is not ${typeWords[type]}`
      : `${one.name} has no generation yet`;

// For each input port of `nodeId`, the outputs of the nodes connected to it, in edge order; and the same per edge.
export function resolveInputs(flow: Flow, nodeId: string): Resolved {
  const node = flow.nodes.find((one) => one.id === nodeId);
  if (node === undefined) return { inputs: {}, edges: [], problems: [{ port: '', node: nodeId, reason: 'No such node' }] };
  const ports = nodeType(node.type).inputs;
  const edges = ports.flatMap((port) =>
    flow.edges
      .filter((edge) => edge.to.node === nodeId && edge.to.port === port.id)
      .flatMap((edge) => {
        const from = flow.nodes.find((one) => one.id === edge.from.node);
        return from === undefined
          ? []
          : [{ id: edge.id, port: port.id, type: port.type, from, assets: nodeOutput(from).filter((asset) => asset.type === port.type) }];
      }),
  );
  return {
    inputs: Object.fromEntries(
      ports.map((port) => [port.id, edges.filter((edge) => edge.port === port.id).flatMap((edge) => edge.assets)]),
    ),
    edges,
    problems: edges
      .filter((edge) => edge.assets.length === 0)
      .map((edge) => ({ port: edge.port, node: edge.from.id, reason: nothingYet(edge.from, edge.type) })),
  };
}
