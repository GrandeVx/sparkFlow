import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import type { NodeType } from '../nodes';
import type { Capabilities } from '../studio';
import { imageAdapter } from './image';
import type { Adapter, Built } from './shared';
import { videoAdapter } from './video';

export type { Adapter, Built } from './shared';

// Node types that run a Studio job. Text and Upload nodes only give what they hold.
export const adapters: Partial<Record<NodeType, Adapter>> = { image: imageAdapter, video: videoAdapter };

export function buildRequest(node: FlowNode, inputs: ResolvedInputs, caps: Capabilities): Built {
  const adapter = adapters[node.type];
  return adapter === undefined ? { ok: false, errors: [`A ${node.type} node does not run`] } : adapter(node, inputs, caps);
}
