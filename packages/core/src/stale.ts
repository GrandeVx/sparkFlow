import type { Flow } from './flow';
import { resolveInputs, selectedGeneration } from './inputs';

// cyrb53: a fast 53-bit string hash. Not cryptographic; it tells two inputs apart, which is all a stale marker needs.
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ char, 2654435761);
    h2 = Math.imul(h2 ^ char, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

// What a run of `nodeId` would be made from now: its type, prompt and params, and what each incoming edge gives, in
// order. A changed upstream output (another generation selected, new text) changes it.
export function inputsHash(flow: Flow, nodeId: string): string {
  const node = flow.nodes.find((one) => one.id === nodeId);
  if (node === undefined) return '';
  const params = Object.entries(node.params).toSorted(([a], [b]) => a.localeCompare(b));
  const inputs = resolveInputs(flow, nodeId).edges.map((edge) => [edge.id, edge.port, edge.assets]);
  return hash(JSON.stringify([node.type, node.prompt, params, inputs]));
}

// Whether the node's output was made from something other than what it would be made from now. False for a node
// with no output, or whose output predates the hash.
export function isStale(flow: Flow, nodeId: string): boolean {
  const node = flow.nodes.find((one) => one.id === nodeId);
  const made = node === undefined ? undefined : selectedGeneration(node)?.inputsHash;
  return made !== undefined && made !== inputsHash(flow, nodeId);
}
