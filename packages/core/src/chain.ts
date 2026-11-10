import type { Flow } from './flow';

// `from` and every node downstream of it, each once, every node after all of its upstream nodes in the set; ties
// in the flow's node order. Empty when `from` is not in the flow.
export function chainOrder(flow: Flow, from: string): string[] {
  if (!flow.nodes.some((node) => node.id === from)) return [];
  const reached = new Set([from]);
  for (const id of reached) for (const edge of flow.edges) if (edge.from.node === id) reached.add(edge.to.node);
  const inside = flow.edges.filter((edge) => reached.has(edge.from.node) && reached.has(edge.to.node));
  const order: string[] = [];
  const placed = new Set<string>();
  const nodes = flow.nodes.filter((node) => reached.has(node.id)).map((node) => node.id);
  // Kahn's algorithm, picking the first ready node in flow order each time. A flow has no loops (canConnect).
  while (order.length < nodes.length) {
    const next = nodes.find(
      (id) => !placed.has(id) && inside.every((edge) => edge.to.node !== id || placed.has(edge.from.node)),
    );
    if (next === undefined) break;
    placed.add(next);
    order.push(next);
  }
  return order;
}
