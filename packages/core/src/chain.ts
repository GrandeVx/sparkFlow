import type { Flow } from './flow';

export type ChainPlan = { ok: true; order: string[] } | { ok: false; error: string };

// `from` and every node downstream of it, each once, every node after all of its upstream nodes in the set; ties
// in the flow's node order. Refused when `from` is not in the flow, or when the reached nodes cannot all be ordered
// (a loop, which flowSchema does not let a stored flow have).
export function chainOrder(flow: Flow, from: string): ChainPlan {
  if (!flow.nodes.some((node) => node.id === from)) return { ok: false, error: 'No such node' };
  const reached = new Set([from]);
  for (const id of reached) for (const edge of flow.edges) if (edge.from.node === id) reached.add(edge.to.node);
  const inside = flow.edges.filter((edge) => reached.has(edge.from.node) && reached.has(edge.to.node));
  const nodes = flow.nodes.filter((node) => reached.has(node.id)).map((node) => node.id);
  const order: string[] = [];
  const placed = new Set<string>();
  // Kahn's algorithm, picking the first ready node in flow order each time.
  for (;;) {
    const next = nodes.find(
      (id) => !placed.has(id) && inside.every((edge) => edge.to.node !== id || placed.has(edge.from.node)),
    );
    if (next === undefined) break;
    placed.add(next);
    order.push(next);
  }
  return order.length === nodes.length
    ? { ok: true, order }
    : { ok: false, error: 'The nodes downstream form a loop, so they cannot be run in order' };
}
