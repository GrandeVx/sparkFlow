import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { llmProviderOf, type LlmProvider } from '../llm';
import { joined, pathsOf, promptOf, textsOf, type Built } from './shared';

// The most pictures one LLM request carries; each is read from Studio and sent inline.
export const llmImageLimit = 8;

// An LLM request, recorded as sent: the prompt (connected text first), the connected context as the system message,
// and the paths of connected pictures, which the server reads from Studio and sends inline. Not a Studio job.
export function buildLlmRequest(
  node: FlowNode,
  inputs: ResolvedInputs,
  providers: readonly Pick<LlmProvider, 'id' | 'label' | 'model' | 'vision'>[],
): Built {
  const provider = llmProviderOf(node.params, providers);
  const prompt = promptOf(node, inputs);
  const system = joined(textsOf(inputs, 'context'));
  const images = pathsOf(inputs, 'images');
  const errors = [
    ...(provider === undefined ? ['No LLM is configured on the server'] : []),
    ...(prompt === '' ? ['Write a prompt or connect a Text node'] : []),
    ...(provider !== undefined && images.length > 0 && !provider.vision ? [`${provider.label} does not take images`] : []),
    ...(images.length > llmImageLimit ? [`At most ${llmImageLimit} images in one request`] : []),
  ];
  if (provider === undefined || errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    request: {
      kind: 'llm',
      target: 'llm',
      params: { provider: provider.id, model: provider.model, prompt, ...(system === '' ? {} : { system }), images },
    },
  };
}
