import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import type { NodeType } from '../nodes';
import type { Capabilities } from '../studio';
import { imageAdapter } from './image';
import { musicAdapter } from './music';
import type { Adapter, Built } from './shared';
import { ttsAdapter } from './tts';
import { upscaleAdapter } from './upscale';
import { videoAdapter } from './video';

export { buildCompositionRequest } from './composition';
export { buildLlmRequest, llmImageLimit } from './llm';
export { buildLtxRequest } from './ltx';
export type { Adapter, Built } from './shared';

// Node types that run a Studio job. Text and Upload nodes only give what they hold; an LLM node runs buildLlmRequest,
// a Video node on an LTX engine buildLtxRequest, a Composition node buildCompositionRequest (it needs its clips' lengths, which the runner reads from Studio).
export const adapters: Partial<Record<NodeType, Adapter>> = {
  image: imageAdapter,
  video: videoAdapter,
  tts: ttsAdapter,
  music: musicAdapter,
  upscale: upscaleAdapter,
};

export function buildRequest(node: FlowNode, inputs: ResolvedInputs, caps: Capabilities): Built {
  const adapter = adapters[node.type];
  return adapter === undefined ? { ok: false, errors: [`A ${node.type} node does not run`] } : adapter(node, inputs, caps);
}
