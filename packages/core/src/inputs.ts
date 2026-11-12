import type { Asset } from './assets';
import type { Flow, FlowNode, Generation } from './flow';
import { picturesOf } from './library';
import { nodeType, type PortType } from './nodes';
import { trimMedia } from './trim';

// The types a node gives: an Upload node its file's (none without one), a Trim node what it cuts (either while it is
// connected to nothing), any other its type's outputs.
export function outputTypes(node: FlowNode): readonly PortType[] {
  if (node.type === 'upload') return node.asset === undefined ? [] : [node.asset.type];
  const media = node.type === 'trim' ? trimMedia(node.params) : undefined;
  return media === undefined ? nodeType(node.type).outputs : [media];
}

// The type a node gives first (its handle's colour), or null for an Upload node with no file yet.
export function outputType(node: FlowNode): PortType | null {
  return outputTypes(node)[0] ?? null;
}

export function selectedGeneration(node: FlowNode): Generation | undefined {
  const ok = node.generations.filter((generation) => generation.status === 'ok');
  return ok.find((generation) => generation.id === node.selected) ?? ok.at(-1);
}

// What a node gives downstream; empty when it has nothing yet.
export function nodeOutput(node: FlowNode): Asset[] {
  if (node.type === 'text') return node.prompt.trim() === '' ? [] : [{ type: 'text', text: node.prompt }];
  if (node.type === 'upload') return node.asset === undefined ? [] : [node.asset];
  if (node.type === 'character' || node.type === 'place') {
    const { entry } = node;
    if (entry === undefined) return [];
    return [
      ...picturesOf(entry.kind, entry.pictures).map((path) => ({ type: 'image' as const, path })),
      // The library's consent for this clip goes with it (snapshotOf): a Text to Speech node does not ask again.
      ...(entry.voice === undefined ? [] : [{ type: 'audio' as const, path: entry.voice, consent: true as const }]),
    ];
  }
  return selectedGeneration(node)?.assets ?? [];
}

export type ResolvedInputs = Record<string, Asset[]>;
export type InputProblem = { port: string; node: string; reason: string };
// One incoming edge and what its upstream node gives that the port takes.
export type ResolvedEdge = { id: string; port: string; type: PortType; from: FlowNode; assets: Asset[] };
export type Resolved = { inputs: ResolvedInputs; edges: ResolvedEdge[]; problems: InputProblem[] };

const typeWords: Record<PortType, string> = { image: 'a picture', video: 'a video', audio: 'a sound', text: 'a text' };

// Why `one` gives a port of `type` nothing: an Upload node may hold a file of another type.
function nothingYet(one: FlowNode, type: PortType): string {
  if (one.type === 'text') return `${one.name} is empty`;
  if (one.type === 'upload') return one.asset === undefined ? `${one.name} has no file yet` : `${one.name} is not ${typeWords[type]}`;
  if (one.type === 'character' || one.type === 'place') {
    if (one.entry === undefined) return `${one.name} has no ${one.type} chosen`;
    return type === 'audio' ? `${one.name} has no voice with consent` : `${one.name} has no pictures yet`;
  }
  return `${one.name} has no generation yet`;
}

// For each input port of `nodeId`, the outputs of the nodes connected to it, in edge order; and the same per edge. A
// single port takes the first asset of its type an upstream node gives, a multi port all of them.
export function resolveInputs(flow: Flow, nodeId: string): Resolved {
  const node = flow.nodes.find((one) => one.id === nodeId);
  if (node === undefined) return { inputs: {}, edges: [], problems: [{ port: '', node: nodeId, reason: 'No such node' }] };
  const ports = nodeType(node.type).inputs;
  const edges = ports.flatMap((port) =>
    flow.edges
      .filter((edge) => edge.to.node === nodeId && edge.to.port === port.id)
      .flatMap((edge) => {
        const from = flow.nodes.find((one) => one.id === edge.from.node);
        const given = from === undefined ? [] : nodeOutput(from).filter((asset) => asset.type === port.type);
        return from === undefined
          ? []
          : [{ id: edge.id, port: port.id, type: port.type, from, assets: port.multi ? given : given.slice(0, 1) }];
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
