import type { Edge, Flow } from './flow';
import { outputType } from './inputs';
import { inputPort } from './nodes';
import type { Capabilities } from './studio';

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

// Whether `edge` may be added to `flow`. Without `caps`, a multi port's limit is not checked.
export function canConnect(flow: Flow, edge: Edge, caps?: Capabilities): Check {
  const from = flow.nodes.find((node) => node.id === edge.from.node);
  const to = flow.nodes.find((node) => node.id === edge.to.node);
  if (from === undefined || to === undefined) return { ok: false, reason: 'Both nodes must be in the flow' };
  if (from.id === to.id) return { ok: false, reason: 'A node cannot feed itself' };
  const port = inputPort(to.type, edge.to.port);
  if (port === undefined) return { ok: false, reason: `${to.name} has no input ${edge.to.port}` };
  const type = outputType(from);
  if (type !== port.type) {
    return { ok: false, reason: `${port.id} takes ${port.type}, ${from.name} gives ${type ?? 'nothing yet'}` };
  }
  const taken = flow.edges.filter((other) => other.to.node === to.id && other.to.port === port.id);
  if (taken.some((other) => other.from.node === from.id)) return { ok: false, reason: 'Already connected' };
  const max = port.multi ? ((caps && port.max?.(caps)) ?? Infinity) : 1;
  if (taken.length >= max) return { ok: false, reason: `${port.id} takes at most ${max}` };
  if (reaches(flow, to.id, from.id)) return { ok: false, reason: 'That would make a loop' };
  return { ok: true };
}
