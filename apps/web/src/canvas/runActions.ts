import { givesOnly, type NodeType } from '@spark-flow/core';

// The run actions a node's menu offers, each enabled or not; an absent one is not offered. A node that only gives
// what it holds (text, a file, a character or place) has no Run nor generations, but "Run from here" runs what it feeds.
export type RunActions = { run?: boolean; runFrom: boolean; deleteGeneration?: boolean };

export function runActions(type: NodeType, state: { busy: boolean; chainRunning: boolean; hasGeneration: boolean }): RunActions {
  const runFrom = !state.busy && !state.chainRunning;
  if (givesOnly(type)) return { runFrom };
  return { run: !state.busy, runFrom, deleteGeneration: state.hasGeneration && !state.busy };
}
