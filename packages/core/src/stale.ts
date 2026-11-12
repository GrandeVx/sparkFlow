import type { Flow } from './flow';
import { composeBody } from './compose';
import { compositionKey } from './composition';
import { resolveInputs, selectedGeneration } from './inputs';
import { runInputs } from './mentions';
import type { Capabilities } from './studio';
import { sizeFallback } from './videoParams';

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

// What a run of `nodeId` would be made from now, as its adapter sees it: its type, its prompt with mentions written
// out (so renaming a mentioned node counts), its params and looks, and what each port gets, in order. A changed upstream output
// (another take selected, new text) changes it; the same output connected again by a new edge does not.
// With `caps`, a Video node that runs at a smaller size than its own, Studio's limits being lower now, counts that
// size too. A Video node whose references are declared to Studio (compose.ts) counts what it declares: the names and
// descriptions of its characters and places.
export function inputsHash(flow: Flow, nodeId: string, caps?: Capabilities): string {
  const { node, inputs } = runInputs(flow, nodeId, caps);
  if (node === undefined) return '';
  // An export: what it would be made of, so an equal export is not out of date (a reordered edge list, a disconnected
  // clip's leftover trim).
  if (node.type === 'composition') return hash(JSON.stringify([node.type, compositionKey(node, resolveInputs(flow, nodeId).edges)]));
  // A Video node on an engine of ours with an audio connected is as long as the audio: its own length (`frames`, a
  // param Studio does not have) is hidden and counts for nothing.
  const hidden = node.type === 'video' && (inputs['refAudios'] ?? []).length > 0 ? ['frames'] : [];
  const params = Object.entries(node.params).filter(([key]) => !hidden.includes(key)).toSorted(([a], [b]) => a.localeCompare(b));
  const ports = Object.entries(inputs).toSorted(([a], [b]) => a.localeCompare(b));
  // Looks only when there are some, so the outputs of nodes without them stay up to date.
  const looks = node.looks === undefined || node.looks.length === 0 ? [] : [node.looks];
  // Not for a node on an engine of ours (its `quality` is not one of Studio's): Studio's limits do not apply to it.
  const quality = node.params['quality'];
  const studio = quality === undefined || (caps !== undefined && Object.hasOwn(caps.state.qualities, String(quality)));
  const fallback = caps && node.type === 'video' && studio ? sizeFallback(caps, node.params) : null;
  const composed = composeBody(flow, nodeId, caps);
  return hash(
    JSON.stringify([
      node.type,
      node.prompt,
      params,
      ports,
      ...looks,
      ...(fallback === null ? [] : [{ fallback }]),
      ...(composed === null ? [] : [{ composed }]),
    ]),
  );
}

// Whether the node's output was made from something other than what it would be made from now. False for a node
// with no output, or whose output predates the hash.
export function isStale(flow: Flow, nodeId: string, caps?: Capabilities): boolean {
  const node = flow.nodes.find((one) => one.id === nodeId);
  const made = node === undefined ? undefined : selectedGeneration(node)?.inputsHash;
  return made !== undefined && made !== inputsHash(flow, nodeId, caps);
}
