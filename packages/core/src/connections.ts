import type { Edge, Flow, FlowNode } from './flow';
import { nodeOutput, outputTypes } from './inputs';
import { inputPort, type PortDef } from './nodes';
import type { Capabilities } from './studio';
import { trimMedia } from './trim';

export type Check = { ok: true } | { ok: false; reason: string };

// Whether `target` is downstream of `start`.
function reaches(flow: Flow, start: string, target: string): boolean {
  const seen = new Set([start]);
  for (const id of seen) {
    if (id === target) return true;
    for (const edge of flow.edges) if (edge.from.node === id) seen.add(edge.to.node);
  }
  return false;
}

// How many of a multi port's places a node takes: each asset of the port's type it gives, and one while it has none.
const places = (node: FlowNode | undefined, port: PortDef) =>
  Math.max(1, node === undefined ? 0 : nodeOutput(node).filter((asset) => asset.type === port.type).length);

// Whether `edge` may be added to `flow`. Without `caps`, a multi port's limit is not checked.
export function canConnect(flow: Flow, edge: Edge, caps?: Capabilities): Check {
  const from = flow.nodes.find((node) => node.id === edge.from.node);
  const to = flow.nodes.find((node) => node.id === edge.to.node);
  if (from === undefined || to === undefined) return { ok: false, reason: 'Both nodes must be in the flow' };
  if (from.id === to.id) return { ok: false, reason: 'A node cannot feed itself' };
  const port = inputPort(to.type, edge.to.port);
  if (port === undefined) return { ok: false, reason: `${to.name} has no input ${edge.to.port}` };
  const types = outputTypes(from);
  if (!types.includes(port.type)) {
    return { ok: false, reason: `${port.id} takes ${port.type}, ${from.name} gives ${types.join(' and ') || 'nothing yet'}` };
  }
  // A Trim node cuts one clip or one sound, and gives what it cuts: it takes another type only while it feeds nothing.
  if (to.type === 'trim') {
    const other = flow.edges.find((one) => one.to.node === to.id && one.to.port !== port.id);
    if (other !== undefined) return { ok: false, reason: `${to.name} trims one video or one sound: disconnect its ${other.to.port} first` };
    const media = trimMedia(to.params);
    if (media !== undefined && media !== port.type && flow.edges.some((one) => one.from.node === to.id)) {
      return { ok: false, reason: `${to.name} gives ${media} to the nodes it feeds: disconnect them first` };
    }
  }
  const taken = flow.edges.filter((other) => other.to.node === to.id && other.to.port === port.id);
  if (taken.some((other) => other.from.node === from.id)) return { ok: false, reason: 'Already connected' };
  // A single port takes the first asset of one node; a multi port counts every asset.
  const max = port.multi ? ((caps && port.max?.(caps)) ?? Infinity) : 1;
  const used = port.multi ? taken.reduce((sum, other) => sum + places(flow.nodes.find((node) => node.id === other.from.node), port), 0) : taken.length;
  const adding = port.multi ? places(from, port) : 1;
  if (used + adding > max) {
    return { ok: false, reason: `${port.id} takes at most ${max}${adding > 1 ? `; ${from.name} gives ${adding}` : ''}` };
  }
  if (reaches(flow, to.id, from.id)) return { ok: false, reason: 'That would make a loop' };
  return { ok: true };
}
