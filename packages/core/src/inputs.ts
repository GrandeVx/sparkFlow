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

// For each input port of `nodeId`, the outputs of the nodes connected to it, in edge order.
export function resolveInputs(flow: Flow, nodeId: string): { inputs: ResolvedInputs; problems: InputProblem[] } {
  const node = flow.nodes.find((one) => one.id === nodeId);
  if (node === undefined) return { inputs: {}, problems: [{ port: '', node: nodeId, reason: 'No such node' }] };
  const results = nodeType(node.type).inputs.map((port) => {
    const upstream = flow.edges
      .filter((edge) => edge.to.node === nodeId && edge.to.port === port.id)
      .map((edge) => flow.nodes.find((one) => one.id === edge.from.node))
      .filter((one) => one !== undefined);
    const found = upstream.map((one) => ({ one, assets: nodeOutput(one).filter((asset) => asset.type === port.type) }));
    const problems = found
      .filter(({ assets }) => assets.length === 0)
      .map(({ one }) => ({
        port: port.id,
        node: one.id,
        reason:
          one.type === 'text'
            ? `${one.name} is empty`
            : one.type === 'upload'
              ? `${one.name} has no file yet`
              : `${one.name} has no generation yet`,
      }));
    return { port: port.id, assets: found.flatMap(({ assets }) => assets), problems };
  });
  return {
    inputs: Object.fromEntries(results.map(({ port, assets }) => [port, assets])),
    problems: results.flatMap(({ problems }) => problems),
  };
}
