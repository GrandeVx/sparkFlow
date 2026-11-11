import { isStale, type Capabilities } from '@spark-flow/core';
import { toFlow, type CanvasEdge, type CanvasNode, type FlowMeta } from '../flow/convert';

type Graph = { meta: FlowMeta | null; nodes: readonly CanvasNode[]; edges: readonly CanvasEdge[] };
type Memo = { nodes: readonly CanvasNode[]; edges: readonly CanvasEdge[]; caps: Capabilities | undefined; stale: ReadonlySet<string> };

let memo: Memo | null = null;

// Whether two node lists hold the same nodes with the same contents: a move, a resize or a selection makes new node
// objects around the same `data`, which is all staleness reads.
const sameData = (a: readonly CanvasNode[], b: readonly CanvasNode[]) =>
  a.length === b.length && a.every((node, i) => node.id === b[i]?.id && node.data === b[i]?.data);

// The nodes whose output was made from other inputs than they have now (core's isStale), not counting running
// ones: their run will answer it. Worked out once per change of what it reads (contents and edges), and shared by
// every node, so dragging does not hash the flow again. `caps`: Studio's, once read (a size it no longer takes counts).
export function staleNodes({ meta, nodes, edges }: Graph, caps?: Capabilities): ReadonlySet<string> {
  if (memo !== null && memo.edges === edges && memo.caps === caps && sameData(memo.nodes, nodes)) return memo.stale;
  const flow = meta && toFlow(meta, nodes, edges);
  const stale = new Set(
    flow === null
      ? []
      : nodes
          .filter((node) => node.data.pendingJob === undefined && node.data.submitting === undefined && isStale(flow, node.id, caps))
          .map((node) => node.id),
  );
  memo = { nodes, edges, caps, stale };
  return stale;
}
