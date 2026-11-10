import type { FlowNode, Generation } from '@spark-flow/core';

// The generation a node shows: the one the user stepped to; else its chosen output; else, after a run, the newest
// generation, even a failed one, so the failure is seen.
export function shownGeneration(node: FlowNode, viewing: string | undefined): Generation | undefined {
  const { generations } = node;
  const stepped = generations.find((generation) => generation.id === viewing);
  if (stepped) return stepped;
  const chosen = generations.find((generation) => generation.id === node.selected && generation.status === 'ok');
  return chosen ?? generations.at(-1);
}
